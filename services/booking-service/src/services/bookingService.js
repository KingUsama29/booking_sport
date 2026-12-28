import { randomBytes } from 'node:crypto';
import {
  badRequest,
  buildSlotRange,
  buildWibIso,
  conflict,
  forbidden,
  isValidDateString,
  notFound,
  parseHourFromTime,
  parseTimeToMinutes,
} from '@booking-sport/shared';

function generateOrderId(dateStr) {
  const compactDate = dateStr.replace(/-/g, '');
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `BOOK-${compactDate}-${suffix}`;
}

export function createBookingService({
  bookingRepository,
  venueClient,
  pricingClient,
  paymentClient,
  notificationClient,
  userClient = null,
  expiryMinutes = 15,
  cronGraceSeconds = 30,
  nowProvider = () => new Date(),
  logger = null,
}) {
  function dispatchNotificationNonBlocking(booking, template, requestId) {
    if (!notificationClient) return;

    Promise.resolve()
      .then(async () => {
        await notificationClient.post(
          '/notifications/email',
          {
            to: booking.customer_email,
            template,
            data: {
              order_id: booking.order_id,
              customer_name: booking.customer_name,
              venue_name: booking.venue_name,
              field_name: booking.field_name,
              tanggal: booking.tanggal,
              jam_mulai: booking.jam_mulai,
              jam_selesai: booking.jam_selesai,
              total_amount: booking.total_amount,
              dp_amount: booking.dp_amount,
            },
          },
          { requestId }
        );
        await bookingRepository.updateNotificationStatus(booking.id, 'SENT');
      })
      .catch(async (err) => {
        if (logger) {
          logger.warn(
            { err, bookingId: booking.id, orderId: booking.order_id, template },
            'non-blocking email notification failed'
          );
        }
        await bookingRepository.updateNotificationStatus(booking.id, 'FAILED').catch(() => {});
      });
  }

  async function resolveCustomerSnapshot(user, requestId) {
    if (user.nama && user.email) {
      return { nama: user.nama, email: user.email };
    }
    if (!userClient) {
      throw badRequest('Data identitas pelanggan tidak lengkap untuk reservasi.', 'MISSING_CUSTOMER_PROFILE');
    }
    const res = await userClient.get(`/internal/users/${user.id}`, { requestId });
    const profile = res.data?.data;
    if (!profile || !profile.email) {
      throw notFound('Profil pelanggan tidak ditemukan.', 'USER_NOT_FOUND');
    }
    return { nama: profile.nama, email: profile.email };
  }

  return {
    async createReservation({ user, payload, requestId }) {
      const { field_id, tanggal, jam_mulai, durasi_jam } = payload;

      if (!isValidDateString(tanggal)) {
        throw badRequest('Format tanggal tidak valid (YYYY-MM-DD).', 'INVALID_DATE');
      }

      const startHour = parseHourFromTime(jam_mulai);
      const endHour = startHour + durasi_jam;
      if (endHour > 24) {
        throw badRequest('Reservasi tidak boleh melewati pukul 24:00 WIB.', 'INVALID_DURATION');
      }

      const slot = buildSlotRange(tanggal, startHour, durasi_jam);
      const now = nowProvider();
      if (slot.startDate.getTime() <= now.getTime()) {
        throw badRequest('Tidak dapat memesan slot waktu yang sudah lewat.', 'PAST_SLOT_NOT_ALLOWED');
      }

      // 1. Fetch field details, opening hours, and server-side tariffs from venue-service
      const fieldRes = await venueClient.get(`/fields/${field_id}`, { requestId });
      const field = fieldRes.data?.data;
      if (!field) {
        throw notFound('Lapangan tidak ditemukan.', 'FIELD_NOT_FOUND');
      }
      if (!field.is_active) {
        throw badRequest('Lapangan sedang tidak aktif dan tidak dapat dipesan.', 'FIELD_INACTIVE');
      }

      const openHour = parseTimeToMinutes(field.venue.jam_buka) / 60;
      const closeHour = parseTimeToMinutes(field.venue.jam_tutup) / 60;
      if (startHour < openHour || endHour > closeHour) {
        throw badRequest(
          `Slot berada di luar jam operasional venue (${field.venue.jam_buka} - ${field.venue.jam_tutup} WIB).`,
          'OUTSIDE_OPERATING_HOURS'
        );
      }

      // 2. Resolve customer name & email snapshot (for zero-dependency notifications later)
      const customer = await resolveCustomerSnapshot(user, requestId);

      // 3. Calculate total & 50% DP strictly server-side via pricing-service
      const priceRes = await pricingClient.post(
        '/pricing/calculate',
        {
          tanggal,
          jam_mulai,
          durasi_jam,
          tariff: field.tariff,
        },
        { requestId }
      );
      const pricing = priceRes.data?.data;
      if (!pricing || typeof pricing.total_amount !== 'number' || typeof pricing.dp_amount !== 'number') {
        throw badRequest('Gagal menghitung total harga dan DP.', 'PRICING_INVALID');
      }

      // 4. Insert PENDING booking — PostgreSQL btree_gist rejects concurrent overlap with 23P01 -> 409
      const orderId = generateOrderId(tanggal);
      const expiresAt = new Date(now.getTime() + expiryMinutes * 60 * 1000);

      const pendingBooking = await bookingRepository.createPendingBooking({
        orderId,
        fieldId: field.id,
        ownerId: field.owner_id,
        userId: user.id,
        customerName: customer.nama,
        customerEmail: customer.email,
        fieldName: field.nama,
        venueName: field.venue.nama,
        pgSlotRange: slot.pgRange,
        durationHours: durasi_jam,
        totalAmount: pricing.total_amount,
        dpAmount: pricing.dp_amount,
        expiresAt,
      });

      // 5. Call payment-service to create Midtrans Snap session (with Saga rollback on failure!)
      try {
        const payRes = await paymentClient.post(
          '/internal/payments',
          {
            order_id: pendingBooking.order_id,
            booking_id: pendingBooking.id,
            owner_id: pendingBooking.owner_id,
            field_id: pendingBooking.field_id,
            user_id: pendingBooking.user_id,
            amount: pendingBooking.dp_amount,
            customer_name: pendingBooking.customer_name,
            customer_email: pendingBooking.customer_email,
            field_name: `${pendingBooking.venue_name} - ${pendingBooking.field_name}`,
          },
          { requestId }
        );

        const paymentData = payRes.data?.data;
        const updatedBooking = await bookingRepository.attachPaymentInfo(pendingBooking.id, {
          redirectUrl: paymentData.redirect_url,
          snapToken: paymentData.snap_token,
        });

        return {
          ...updatedBooking,
          pricing_breakdown: pricing.breakdown,
          payment: {
            order_id: paymentData.order_id,
            amount: paymentData.amount,
            status: paymentData.status,
            snap_token: paymentData.snap_token,
            redirect_url: paymentData.redirect_url,
          },
        };
      } catch (err) {
        // SAGA ROLLBACK: immediately unlock slot so failed Midtrans calls never leave 15m orphan locks
        await bookingRepository
          .transitionPendingStatus(pendingBooking.id, {
            toStatus: 'FAILED',
            reason: 'PAYMENT_CREATION_FAILED_SAGA_ROLLBACK',
          })
          .catch((rollbackErr) => {
            if (logger) {
              logger.error({ err: rollbackErr, bookingId: pendingBooking.id }, 'saga rollback failed');
            }
          });
        throw err;
      }
    },

    async listMyReservations(userId) {
      return bookingRepository.listByUserId(userId);
    },

    async getReservationById(bookingId, callerUser) {
      const booking = await bookingRepository.findById(bookingId);
      if (!booking) {
        throw notFound('Reservasi tidak ditemukan.', 'BOOKING_NOT_FOUND');
      }

      const isBookingCustomer = booking.user_id === callerUser.id;
      const isFieldOwner = callerUser.role === 'owner' && booking.owner_id === callerUser.id;
      if (!isBookingCustomer && !isFieldOwner) {
        throw forbidden('Anda hanya dapat melihat reservasi milik sendiri.', 'FORBIDDEN');
      }

      return booking;
    },

    async confirmBookingInternal(bookingId, { reason = 'PAYMENT_CONFIRMED', requestId = null } = {}) {
      // Atomic conditional transition: ONLY ONE caller can move PENDING -> CONFIRMED
      const transitioned = await bookingRepository.transitionPendingStatus(bookingId, {
        toStatus: 'CONFIRMED',
        reason,
      });

      if (transitioned) {
        // Non-blocking email notification AFTER DB commit so SMTP never stalls webhook 200 OK
        dispatchNotificationNonBlocking(transitioned, 'booking_confirmed', requestId);
        return { booking: transitioned, transitioned: true, already_confirmed: false };
      }

      const existing = await bookingRepository.findById(bookingId);
      if (!existing) {
        throw notFound('Reservasi tidak ditemukan.', 'BOOKING_NOT_FOUND');
      }
      if (existing.status === 'CONFIRMED') {
        return { booking: existing, transitioned: false, already_confirmed: true };
      }
      if (existing.status === 'EXPIRED') {
        throw conflict(
          'Reservasi sudah berstatus EXPIRED; pembayaran terlambat perlu refund manual.',
          'ALREADY_EXPIRED'
        );
      }
      throw conflict(`Reservasi berstatus ${existing.status} dan tidak dapat dikonfirmasi.`, 'INVALID_STATUS');
    },

    async expireBookingInternal(bookingId, { reason = 'AUTO_EXPIRED_15M', requestId = null } = {}) {
      const transitioned = await bookingRepository.transitionPendingStatus(bookingId, {
        toStatus: 'EXPIRED',
        reason,
      });

      if (transitioned) {
        dispatchNotificationNonBlocking(transitioned, 'booking_expired', requestId);
        return { booking: transitioned, transitioned: true, already_expired: false };
      }

      const existing = await bookingRepository.findById(bookingId);
      if (!existing) {
        throw notFound('Reservasi tidak ditemukan.', 'BOOKING_NOT_FOUND');
      }
      if (existing.status === 'EXPIRED') {
        return { booking: existing, transitioned: false, already_expired: true };
      }
      if (existing.status === 'CONFIRMED') {
        throw conflict('Reservasi sudah CONFIRMED dan tidak dapat dibatalkan.', 'ALREADY_CONFIRMED');
      }
      return { booking: existing, transitioned: false, already_expired: false };
    },

    async reconcileExpiredBookings() {
      const candidates = await bookingRepository.findExpiredPendingCandidates({
        graceSeconds: cronGraceSeconds,
        limit: 50,
      });

      const summary = { checked: candidates.length, expired: 0, confirmed: 0, deferred: 0 };

      for (const booking of candidates) {
        try {
          const res = await paymentClient.post(
            `/internal/payments/${encodeURIComponent(booking.order_id)}/reconcile-expire`,
            {}
          );
          const outcome = res.data?.data?.outcome;

          if (outcome === 'PAID') {
            await this.confirmBookingInternal(booking.id, { reason: 'CRON_RECONCILED_DELAYED_PAYMENT' });
            summary.confirmed += 1;
          } else if (outcome === 'EXPIRED') {
            await this.expireBookingInternal(booking.id, { reason: 'AUTO_EXPIRED_15M' });
            summary.expired += 1;
          } else {
            summary.deferred += 1;
          }
        } catch (err) {
          // Leave PENDING when Midtrans or payment-service is unreachable; retry next tick
          summary.deferred += 1;
          if (logger) {
            logger.warn(
              { err, bookingId: booking.id, orderId: booking.order_id },
              'reconciliation deferred due to payment/Midtrans error'
            );
          }
        }
      }

      return summary;
    },

    async getOccupiedSlotsInternal({ tanggal, fieldIds }) {
      if (!isValidDateString(tanggal)) {
        throw badRequest('Format tanggal harus YYYY-MM-DD.', 'INVALID_DATE');
      }
      const dayStartIso = buildWibIso(tanggal, 0);
      const dayEndIso = buildWibIso(tanggal, 24);
      return bookingRepository.listOccupiedSlots({ dayStartIso, dayEndIso, fieldIds });
    },

    async getOwnerReportInternal({ ownerId, dari, sampai }) {
      if (!isValidDateString(dari) || !isValidDateString(sampai)) {
        throw badRequest('Format tanggal dari/sampai harus YYYY-MM-DD.', 'INVALID_DATE_RANGE');
      }
      if (sampai < dari) {
        throw badRequest('Tanggal sampai tidak boleh lebih awal dari tanggal dari.', 'INVALID_DATE_RANGE');
      }

      const startIso = buildWibIso(dari, 0);
      const endExclusiveIso = buildWibIso(sampai, 24);
      return bookingRepository.getOwnerReport({ ownerId, startIso, endExclusiveIso });
    },
  };
}

