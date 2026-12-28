export function createPaymentRepository(pool) {
  return {
    async findByBookingId(bookingId) {
      const { rows } = await pool.query(
        `SELECT *
         FROM payments
         WHERE booking_id = $1`,
        [bookingId]
      );
      return rows[0] || null;
    },

    async findByOrderId(orderId) {
      const { rows } = await pool.query(
        `SELECT *
         FROM payments
         WHERE order_id = $1`,
        [orderId]
      );
      return rows[0] || null;
    },

    async createPending({ orderId, bookingId, ownerId, fieldId, userId, amount }) {
      const { rows } = await pool.query(
        `INSERT INTO payments (order_id, booking_id, owner_id, field_id, user_id, amount, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
         RETURNING *`,
        [orderId, bookingId, ownerId, fieldId, userId, amount]
      );
      return rows[0];
    },

    async attachSnapDetails(paymentId, { snapToken, redirectUrl }) {
      const { rows } = await pool.query(
        `UPDATE payments
         SET status = 'PENDING', snap_token = $1, redirect_url = $2, updated_at = NOW()
         WHERE id = $3 AND status IN ('PENDING', 'FAILED')
         RETURNING *`,
        [snapToken, redirectUrl, paymentId]
      );
      return rows[0];
    },

    async markStatus(
      paymentId,
      { status, midtransTransactionStatus = null, midtransPaymentType = null, bookingSynced = null, setPaidAt = false }
    ) {
      // Never allow SQL-level downgrade from PAID or NEEDS_MANUAL_REFUND back to EXPIRED or FAILED
      const guardClause =
        status === 'EXPIRED' || status === 'FAILED'
          ? `AND status NOT IN ('PAID', 'NEEDS_MANUAL_REFUND')`
          : '';

      const { rows } = await pool.query(
        `UPDATE payments
         SET
           status = $1,
           midtrans_transaction_status = COALESCE($2, midtrans_transaction_status),
           midtrans_payment_type = COALESCE($3, midtrans_payment_type),
           booking_synced = COALESCE($4, booking_synced),
           paid_at = CASE WHEN $5::boolean THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
           updated_at = NOW()
         WHERE id = $6 ${guardClause}
         RETURNING *`,
        [status, midtransTransactionStatus, midtransPaymentType, bookingSynced, setPaidAt, paymentId]
      );
      return rows[0] || null;
    },

    async updateMidtransMetadata(paymentId, { midtransTransactionStatus, midtransPaymentType }) {
      const { rows } = await pool.query(
        `UPDATE payments
         SET
           midtrans_transaction_status = COALESCE($1, midtrans_transaction_status),
           midtrans_payment_type = COALESCE($2, midtrans_payment_type),
           updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [midtransTransactionStatus, midtransPaymentType, paymentId]
      );
      return rows[0];
    },

    async insertWebhookLog({
      orderId,
      transactionStatus,
      statusCode,
      grossAmount,
      signatureValid,
      processedOutcome,
      rawPayload,
    }) {
      await pool.query(
        `INSERT INTO webhook_logs (
           order_id, transaction_status, status_code, gross_amount,
           signature_valid, processed_outcome, raw_payload
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          orderId,
          transactionStatus || null,
          statusCode || null,
          grossAmount || null,
          signatureValid,
          processedOutcome,
          JSON.stringify(rawPayload),
        ]
      );
    },

    async getOwnerReport({ ownerId, startIso, endExclusiveIso }) {
      const summaryRes = await pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount ELSE 0 END), 0)::bigint AS total_dp_diterima,
           COUNT(*) FILTER (WHERE status = 'PAID')::int AS jumlah_transaksi_paid,
           COUNT(*) FILTER (WHERE status = 'NEEDS_MANUAL_REFUND')::int AS jumlah_perlu_refund_manual,
           COALESCE(SUM(CASE WHEN status = 'NEEDS_MANUAL_REFUND' THEN amount ELSE 0 END), 0)::bigint AS total_perlu_refund_manual
         FROM payments
         WHERE owner_id = $1
           AND COALESCE(paid_at, updated_at) >= $2::timestamptz
           AND COALESCE(paid_at, updated_at) < $3::timestamptz
           AND status IN ('PAID', 'NEEDS_MANUAL_REFUND')`,
        [ownerId, startIso, endExclusiveIso]
      );

      const perFieldRes = await pool.query(
        `SELECT
           field_id,
           COALESCE(SUM(amount), 0)::bigint AS total_dp_diterima,
           COUNT(*)::int AS jumlah_transaksi_paid
         FROM payments
         WHERE owner_id = $1
           AND status = 'PAID'
           AND paid_at >= $2::timestamptz
           AND paid_at < $3::timestamptz
         GROUP BY field_id`,
        [ownerId, startIso, endExclusiveIso]
      );

      const s = summaryRes.rows[0];
      return {
        total_dp_diterima: Number(s.total_dp_diterima),
        jumlah_transaksi_paid: s.jumlah_transaksi_paid,
        jumlah_perlu_refund_manual: s.jumlah_perlu_refund_manual,
        total_perlu_refund_manual: Number(s.total_perlu_refund_manual),
        per_field: perFieldRes.rows.map((r) => ({
          field_id: r.field_id,
          total_dp_diterima: Number(r.total_dp_diterima),
          jumlah_transaksi_paid: r.jumlah_transaksi_paid,
        })),
      };
    },
  };
}
