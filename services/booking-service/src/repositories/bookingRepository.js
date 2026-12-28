import { formatHour, getWibParts } from '@booking-sport/shared';

function mapBookingRow(row) {
  const startParts = getWibParts(row.slot_start);
  const startHour = startParts.hour;
  const endHour = startHour + Number(row.duration_hours);

  return {
    id: row.id,
    order_id: row.order_id,
    field_id: row.field_id,
    owner_id: row.owner_id,
    user_id: row.user_id,
    customer_name: row.customer_name,
    customer_email: row.customer_email,
    field_name: row.field_name,
    venue_name: row.venue_name,
    tanggal: startParts.dateStr,
    jam_mulai: formatHour(startHour),
    jam_selesai: formatHour(endHour),
    slot_start: row.slot_start,
    slot_end: row.slot_end,
    duration_hours: row.duration_hours,
    total_amount: row.total_amount,
    dp_amount: row.dp_amount,
    sisa_bayar_lokasi: row.total_amount - row.dp_amount,
    status: row.status,
    payment_redirect_url: row.payment_redirect_url,
    payment_token: row.payment_token,
    expires_at: row.expires_at,
    notification_status: row.notification_status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const BOOKING_SELECT = `
  SELECT
    id, order_id, field_id, owner_id, user_id,
    customer_name, customer_email, field_name, venue_name,
    lower(slot) AS slot_start,
    upper(slot) AS slot_end,
    duration_hours, total_amount, dp_amount, status,
    payment_redirect_url, payment_token, expires_at,
    notification_status, created_at, updated_at
  FROM bookings
`;

export function createBookingRepository(pool) {
  return {
    async createPendingBooking({
      orderId,
      fieldId,
      ownerId,
      userId,
      customerName,
      customerEmail,
      fieldName,
      venueName,
      pgSlotRange,
      durationHours,
      totalAmount,
      dpAmount,
      expiresAt,
    }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Serialize concurrent inserts per field_id (64-bit hash, released on COMMIT/ROLLBACK)
        // so PostgreSQL GiST exclusion checks fail fast with 23P01 instead of a 1s 40P01 deadlock.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [fieldId]);

        const { rows } = await client.query(
          `INSERT INTO bookings (
             order_id, field_id, owner_id, user_id,
             customer_name, customer_email, field_name, venue_name,
             slot, duration_hours, total_amount, dp_amount,
             status, expires_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::tstzrange, $10, $11, $12, 'PENDING', $13)
           RETURNING
             id, order_id, field_id, owner_id, user_id,
             customer_name, customer_email, field_name, venue_name,
             lower(slot) AS slot_start, upper(slot) AS slot_end,
             duration_hours, total_amount, dp_amount, status,
             payment_redirect_url, payment_token, expires_at,
             notification_status, created_at, updated_at`,
          [
            orderId,
            fieldId,
            ownerId,
            userId,
            customerName,
            customerEmail,
            fieldName,
            venueName,
            pgSlotRange,
            durationHours,
            totalAmount,
            dpAmount,
            expiresAt,
          ]
        );
        const created = rows[0];

        await client.query(
          `INSERT INTO status_logs (booking_id, from_status, to_status, reason)
           VALUES ($1, NULL, 'PENDING', 'BOOKING_CREATED')`,
          [created.id]
        );

        await client.query('COMMIT');
        return mapBookingRow(created);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async attachPaymentInfo(bookingId, { redirectUrl, snapToken }) {
      const { rows } = await pool.query(
        `UPDATE bookings
         SET payment_redirect_url = $1, payment_token = $2, updated_at = NOW()
         WHERE id = $3
         RETURNING
           id, order_id, field_id, owner_id, user_id,
           customer_name, customer_email, field_name, venue_name,
           lower(slot) AS slot_start, upper(slot) AS slot_end,
           duration_hours, total_amount, dp_amount, status,
           payment_redirect_url, payment_token, expires_at,
           notification_status, created_at, updated_at`,
        [redirectUrl, snapToken, bookingId]
      );
      return rows[0] ? mapBookingRow(rows[0]) : null;
    },

    async findById(bookingId) {
      const { rows } = await pool.query(`${BOOKING_SELECT} WHERE id = $1`, [bookingId]);
      return rows[0] ? mapBookingRow(rows[0]) : null;
    },

    async listByUserId(userId) {
      const { rows } = await pool.query(
        `${BOOKING_SELECT} WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [userId]
      );
      return rows.map(mapBookingRow);
    },

    async transitionPendingStatus(bookingId, { toStatus, reason }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `UPDATE bookings
           SET status = $1, updated_at = NOW()
           WHERE id = $2 AND status = 'PENDING'
           RETURNING
             id, order_id, field_id, owner_id, user_id,
             customer_name, customer_email, field_name, venue_name,
             lower(slot) AS slot_start, upper(slot) AS slot_end,
             duration_hours, total_amount, dp_amount, status,
             payment_redirect_url, payment_token, expires_at,
             notification_status, created_at, updated_at`,
          [toStatus, bookingId]
        );

        if (rows.length === 0) {
          await client.query('COMMIT');
          return null;
        }

        await client.query(
          `INSERT INTO status_logs (booking_id, from_status, to_status, reason)
           VALUES ($1, 'PENDING', $2, $3)`,
          [bookingId, toStatus, reason || null]
        );

        await client.query('COMMIT');
        return mapBookingRow(rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async updateNotificationStatus(bookingId, notificationStatus) {
      await pool.query(
        `UPDATE bookings
         SET notification_status = $1, updated_at = NOW()
         WHERE id = $2`,
        [notificationStatus, bookingId]
      );
    },

    async findExpiredPendingCandidates({ graceSeconds = 30, limit = 50 }) {
      const { rows } = await pool.query(
        `${BOOKING_SELECT}
         WHERE status = 'PENDING'
           AND expires_at + ($1 * INTERVAL '1 second') <= NOW()
         ORDER BY expires_at ASC
         LIMIT $2`,
        [graceSeconds, limit]
      );
      return rows.map(mapBookingRow);
    },

    // PII-FREE: returns ONLY field_id and occupied slot intervals for katalog-aggregator
    async listOccupiedSlots({ dayStartIso, dayEndIso, fieldIds = null }) {
      const params = [dayStartIso, dayEndIso];
      let fieldFilter = '';
      if (Array.isArray(fieldIds) && fieldIds.length > 0) {
        params.push(fieldIds);
        fieldFilter = `AND field_id = ANY($${params.length}::uuid[])`;
      }

      const { rows } = await pool.query(
        `SELECT
           field_id,
           lower(slot) AS slot_start,
           upper(slot) AS slot_end,
           duration_hours
         FROM bookings
         WHERE status IN ('PENDING', 'CONFIRMED')
           AND slot && tstzrange($1::timestamptz, $2::timestamptz, '[)')
           ${fieldFilter}
         ORDER BY field_id ASC, lower(slot) ASC`,
        params
      );

      return rows.map((row) => {
        const startParts = getWibParts(row.slot_start);
        const startHour = startParts.hour;
        const endHour = startHour + Number(row.duration_hours);
        return {
          field_id: row.field_id,
          start_hour: startHour,
          end_hour: endHour,
          jam_mulai: formatHour(startHour),
          jam_selesai: formatHour(endHour),
          slot_start: row.slot_start,
          slot_end: row.slot_end,
        };
      });
    },

    async getOwnerReport({ ownerId, startIso, endExclusiveIso }) {
      const summaryRes = await pool.query(
        `SELECT
           COUNT(*)::int AS total_reservasi,
           COUNT(*) FILTER (WHERE status = 'CONFIRMED')::int AS total_confirmed,
           COUNT(*) FILTER (WHERE status = 'PENDING')::int AS total_pending,
           COUNT(*) FILTER (WHERE status = 'EXPIRED')::int AS total_expired,
           COUNT(*) FILTER (WHERE status = 'FAILED')::int AS total_failed,
           COALESCE(SUM(duration_hours) FILTER (WHERE status = 'CONFIRMED'), 0)::int AS total_jam_terpakai
         FROM bookings
         WHERE owner_id = $1
           AND lower(slot) >= $2::timestamptz
           AND lower(slot) < $3::timestamptz`,
        [ownerId, startIso, endExclusiveIso]
      );

      const perFieldRes = await pool.query(
        `SELECT
           field_id,
           COUNT(*)::int AS total_reservasi,
           COUNT(*) FILTER (WHERE status = 'CONFIRMED')::int AS total_confirmed,
           COUNT(*) FILTER (WHERE status = 'EXPIRED')::int AS total_expired,
           COALESCE(SUM(duration_hours) FILTER (WHERE status = 'CONFIRMED'), 0)::int AS jam_terpakai
         FROM bookings
         WHERE owner_id = $1
           AND lower(slot) >= $2::timestamptz
           AND lower(slot) < $3::timestamptz
         GROUP BY field_id`,
        [ownerId, startIso, endExclusiveIso]
      );

      const s = summaryRes.rows[0];
      return {
        total_reservasi: s.total_reservasi,
        total_confirmed: s.total_confirmed,
        total_pending: s.total_pending,
        total_expired: s.total_expired,
        total_failed: s.total_failed,
        total_jam_terpakai: s.total_jam_terpakai,
        per_field: perFieldRes.rows,
      };
    },
  };
}
