import { createHash } from 'node:crypto';
import {
  badRequest,
  buildWibIso,
  constantTimeEqual,
  forbidden,
  isValidDateString,
  notFound,
  serviceUnavailable,
} from '@booking-sport/shared';

export function computeMidtransSignature({ orderId, statusCode, grossAmount, serverKey }) {
  return createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
}

export function verifyMidtransSignature({ orderId, statusCode, grossAmount, signatureKey, serverKey }) {
  if (
    typeof orderId !== 'string' ||
    typeof statusCode !== 'string' ||
    typeof grossAmount !== 'string' ||
    typeof signatureKey !== 'string' ||
    typeof serverKey !== 'string' ||
    !serverKey.trim()
  ) {
    return false;
  }

  const expected = computeMidtransSignature({ orderId, statusCode, grossAmount, serverKey });
  return constantTimeEqual(signatureKey.toLowerCase(), expected.toLowerCase());
}

export function mapMidtransStatus(transactionStatus, fraudStatus = null) {
  const status = String(transactionStatus || '').toLowerCase();
  const fraud = fraudStatus ? String(fraudStatus).toLowerCase() : null;

  if (status === 'settlement') {
    return 'PAID';
  }
  if (status === 'capture') {
    if (!fraud || fraud === 'accept') {
      return 'PAID';
    }
    return 'PENDING';
  }
  if (status === 'deny' || status === 'cancel' || status === 'expire' || status === 'failure') {
    return 'EXPIRED';
  }
  return 'PENDING';
}

export function createPaymentService({
  paymentRepository,
  midtransClient,
  bookingClient,
  midtransServerKey,
  expiryMinutes = 15,
}) {
  if (!midtransServerKey || !midtransServerKey.trim()) {
    throw new Error('payment-service requires MIDTRANS_SERVER_KEY');
  }

  return {
    async createPayment({
      order_id,
      booking_id,
      owner_id,
      field_id,
      user_id,
      amount,
      customer_name,
      customer_email,
      field_name,
    }) {
      // Idempotency by booking_id: return existing active Snap session if already created
      const existing = await paymentRepository.findByBookingId(booking_id);
      if (existing) {
        if (existing.redirect_url && existing.status === 'PENDING') {
          return existing;
        }
        if (existing.status === 'PAID') {
          return existing;
        }
      }

      const payment =
        existing ||
        (await paymentRepository.createPending({
          orderId: order_id,
          bookingId: booking_id,
          ownerId: owner_id,
          fieldId: field_id,
          userId: user_id,
          amount,
        }));

      try {
        const snap = await midtransClient.createSnapTransaction({
          orderId: payment.order_id,
          grossAmount: payment.amount,
          expiryMinutes,
          customerName: customer_name,
          customerEmail: customer_email,
          itemName: field_name ? `DP 50% ${field_name}` : `DP 50% ${payment.order_id}`,
        });

        return await paymentRepository.attachSnapDetails(payment.id, {
          snapToken: snap.token,
          redirectUrl: snap.redirect_url,
        });
      } catch (err) {
        await paymentRepository.markStatus(payment.id, { status: 'FAILED' });
        throw err;
      }
    },

    async getPaymentByBookingId(bookingId, callerUser) {
      const payment = await paymentRepository.findByBookingId(bookingId);
      if (!payment) {
        throw notFound('Transaksi pembayaran untuk reservasi ini tidak ditemukan.', 'PAYMENT_NOT_FOUND');
      }

      const isCustomerOwner = payment.user_id === callerUser.id;
      const isFieldOwner = callerUser.role === 'owner' && payment.owner_id === callerUser.id;
      if (!isCustomerOwner && !isFieldOwner) {
        throw forbidden('Anda tidak berhak melihat detail pembayaran reservasi ini.', 'FORBIDDEN');
      }

      return payment;
    },

    async handleWebhook(payload, { requestId }) {
      const {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: signatureKey,
        transaction_status: transactionStatus,
        fraud_status: fraudStatus = null,
        payment_type: paymentType = null,
      } = payload;

      // 1. Constant-time SHA-512 signature verification using raw gross_amount string
      const signatureValid = verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount,
        signatureKey,
        serverKey: midtransServerKey,
      });

      if (!signatureValid) {
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: false,
          processedOutcome: 'INVALID_SIGNATURE',
          rawPayload: payload,
        });
        throw forbidden('Signature webhook Midtrans tidak valid.', 'INVALID_WEBHOOK_SIGNATURE');
      }

      // 2. Fetch stored payment record
      const payment = await paymentRepository.findByOrderId(orderId);
      if (!payment) {
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'ORDER_NOT_FOUND',
          rawPayload: payload,
        });
        throw notFound('Order pembayaran tidak ditemukan.', 'PAYMENT_NOT_FOUND');
      }

      // 3. Validate gross_amount matches DP stored in payment_db (exact whole Rupiah, accepts "75000" or "75000.00")
      const isValidAmountFormat = /^\d+(?:\.00?)?$/.test(grossAmount.trim());
      const parsedAmount = Number(grossAmount);
      if (!isValidAmountFormat || !Number.isFinite(parsedAmount) || parsedAmount !== Number(payment.amount)) {
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'AMOUNT_MISMATCH',
          rawPayload: payload,
        });
        throw badRequest('Jumlah pembayaran pada webhook tidak sesuai dengan nilai DP.', 'AMOUNT_MISMATCH');
      }

      const targetStatus = mapMidtransStatus(transactionStatus, fraudStatus);

      // 4. Pending / challenge: record metadata only, do not confirm
      if (targetStatus === 'PENDING') {
        await paymentRepository.updateMidtransMetadata(payment.id, {
          midtransTransactionStatus: transactionStatus,
          midtransPaymentType: paymentType,
        });
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'PENDING_RECORDED',
          rawPayload: payload,
        });
        return { outcome: 'PENDING_RECORDED', order_id: orderId, status: payment.status };
      }

      // 5. Target PAID (settlement / capture+accept)
      if (targetStatus === 'PAID') {
        if (payment.status === 'PAID' && payment.booking_synced) {
          await paymentRepository.insertWebhookLog({
            orderId,
            transactionStatus,
            statusCode,
            grossAmount,
            signatureValid: true,
            processedOutcome: 'DUPLICATE_PAID_IGNORED',
            rawPayload: payload,
          });
          return { outcome: 'DUPLICATE_PAID_IGNORED', order_id: orderId, status: 'PAID' };
        }

        if (payment.status === 'NEEDS_MANUAL_REFUND') {
          await paymentRepository.insertWebhookLog({
            orderId,
            transactionStatus,
            statusCode,
            grossAmount,
            signatureValid: true,
            processedOutcome: 'DUPLICATE_REFUND_IGNORED',
            rawPayload: payload,
          });
          return {
            outcome: 'DUPLICATE_REFUND_IGNORED',
            order_id: orderId,
            status: 'NEEDS_MANUAL_REFUND',
          };
        }

        // Late payment arriving after payment was already marked EXPIRED
        if (payment.status === 'EXPIRED') {
          await paymentRepository.markStatus(payment.id, {
            status: 'NEEDS_MANUAL_REFUND',
            midtransTransactionStatus: transactionStatus,
            midtransPaymentType: paymentType,
            bookingSynced: true,
            setPaidAt: true,
          });
          await paymentRepository.insertWebhookLog({
            orderId,
            transactionStatus,
            statusCode,
            grossAmount,
            signatureValid: true,
            processedOutcome: 'LATE_PAYMENT_NEEDS_MANUAL_REFUND',
            rawPayload: payload,
          });
          return {
            outcome: 'LATE_PAYMENT_NEEDS_MANUAL_REFUND',
            order_id: orderId,
            status: 'NEEDS_MANUAL_REFUND',
          };
        }

        // Sync confirmation with booking-service OUTSIDE any open DB transaction
        try {
          await bookingClient.post(
            `/internal/bookings/${payment.booking_id}/confirm`,
            { order_id: orderId, reason: 'MIDTRANS_WEBHOOK_SETTLEMENT' },
            { requestId }
          );
        } catch (err) {
          if (
            err &&
            err.statusCode === 409 &&
            (err.code === 'ALREADY_EXPIRED' || err.code === 'INVALID_STATUS')
          ) {
            await paymentRepository.markStatus(payment.id, {
              status: 'NEEDS_MANUAL_REFUND',
              midtransTransactionStatus: transactionStatus,
              midtransPaymentType: paymentType,
              bookingSynced: true,
              setPaidAt: true,
            });
            await paymentRepository.insertWebhookLog({
              orderId,
              transactionStatus,
              statusCode,
              grossAmount,
              signatureValid: true,
              processedOutcome: 'LATE_PAYMENT_NEEDS_MANUAL_REFUND',
              rawPayload: payload,
            });
            return {
              outcome: 'LATE_PAYMENT_NEEDS_MANUAL_REFUND',
              order_id: orderId,
              status: 'NEEDS_MANUAL_REFUND',
            };
          }

          // Downstream booking-service failed -> return 503 so Midtrans retries
          await paymentRepository.updateMidtransMetadata(payment.id, {
            midtransTransactionStatus: transactionStatus,
            midtransPaymentType: paymentType,
          });
          await paymentRepository.insertWebhookLog({
            orderId,
            transactionStatus,
            statusCode,
            grossAmount,
            signatureValid: true,
            processedOutcome: 'BOOKING_SYNC_FAILED_RETRY',
            rawPayload: payload,
          });
          throw serviceUnavailable(
            'Booking Service sementara gagal memperbarui status; webhook perlu dikirim ulang.',
            'BOOKING_SYNC_FAILED'
          );
        }

        // Booking Service confirmed -> persist PAID & booking_synced = true, then reply 200 OK
        await paymentRepository.markStatus(payment.id, {
          status: 'PAID',
          midtransTransactionStatus: transactionStatus,
          midtransPaymentType: paymentType,
          bookingSynced: true,
          setPaidAt: true,
        });
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'CONFIRMED',
          rawPayload: payload,
        });

        return { outcome: 'CONFIRMED', order_id: orderId, status: 'PAID' };
      }

      // 6. Target EXPIRED (deny / cancel / expire / failure)
      if (payment.status === 'PAID') {
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'EXPIRE_IGNORED_ALREADY_PAID',
          rawPayload: payload,
        });
        return { outcome: 'EXPIRE_IGNORED_ALREADY_PAID', order_id: orderId, status: 'PAID' };
      }

      if (payment.status === 'EXPIRED' && payment.booking_synced) {
        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'DUPLICATE_EXPIRED_IGNORED',
          rawPayload: payload,
        });
        return { outcome: 'DUPLICATE_EXPIRED_IGNORED', order_id: orderId, status: 'EXPIRED' };
      }

      try {
        await bookingClient.post(
          `/internal/bookings/${payment.booking_id}/expire`,
          { order_id: orderId, reason: `MIDTRANS_WEBHOOK_${String(transactionStatus).toUpperCase()}` },
          { requestId }
        );
      } catch (err) {
        if (err && err.statusCode === 409 && err.code === 'ALREADY_CONFIRMED') {
          await paymentRepository.insertWebhookLog({
            orderId,
            transactionStatus,
            statusCode,
            grossAmount,
            signatureValid: true,
            processedOutcome: 'EXPIRE_IGNORED_BOOKING_CONFIRMED',
            rawPayload: payload,
          });
          return { outcome: 'EXPIRE_IGNORED_BOOKING_CONFIRMED', order_id: orderId, status: payment.status };
        }

        await paymentRepository.insertWebhookLog({
          orderId,
          transactionStatus,
          statusCode,
          grossAmount,
          signatureValid: true,
          processedOutcome: 'BOOKING_EXPIRE_SYNC_FAILED_RETRY',
          rawPayload: payload,
        });
        throw serviceUnavailable(
          'Booking Service sementara gagal memproses pembatalan; webhook perlu dikirim ulang.',
          'BOOKING_EXPIRE_SYNC_FAILED'
        );
      }

      await paymentRepository.markStatus(payment.id, {
        status: 'EXPIRED',
        midtransTransactionStatus: transactionStatus,
        midtransPaymentType: paymentType,
        bookingSynced: true,
      });
      await paymentRepository.insertWebhookLog({
        orderId,
        transactionStatus,
        statusCode,
        grossAmount,
        signatureValid: true,
        processedOutcome: 'EXPIRED',
        rawPayload: payload,
      });

      return { outcome: 'EXPIRED', order_id: orderId, status: 'EXPIRED' };
    },

    async reconcileForExpiration(orderId) {
      const payment = await paymentRepository.findByOrderId(orderId);
      if (!payment) {
        // Payment row never existed (edge case); safe to expire orphaned booking
        return { outcome: 'EXPIRED', reason: 'PAYMENT_RECORD_MISSING' };
      }

      if (payment.status === 'PAID') {
        return { outcome: 'PAID', reason: 'PAYMENT_ALREADY_PAID' };
      }

      if (payment.status === 'EXPIRED') {
        return { outcome: 'EXPIRED', reason: 'PAYMENT_ALREADY_EXPIRED' };
      }

      // Query Midtrans live status before expiring (protects delayed webhooks)
      const statusRes = await midtransClient.getTransactionStatus(orderId);

      if (statusRes.notFound) {
        const updated = await paymentRepository.markStatus(payment.id, {
          status: 'EXPIRED',
          midtransTransactionStatus: '404_not_selected',
          bookingSynced: true,
        });
        if (!updated) {
          return { outcome: 'PAID', reason: 'PAYMENT_CONCURRENTLY_PAID' };
        }
        return { outcome: 'EXPIRED', reason: 'MIDTRANS_404_UNSELECTED' };
      }

      const mapped = mapMidtransStatus(statusRes.transaction_status, statusRes.fraud_status);

      if (mapped === 'PAID') {
        await paymentRepository.markStatus(payment.id, {
          status: 'PAID',
          midtransTransactionStatus: statusRes.transaction_status,
          midtransPaymentType: statusRes.payment_type,
          bookingSynced: true,
          setPaidAt: true,
        });
        return { outcome: 'PAID', reason: 'MIDTRANS_DELAYED_SETTLEMENT' };
      }

      if (mapped === 'EXPIRED') {
        const updated = await paymentRepository.markStatus(payment.id, {
          status: 'EXPIRED',
          midtransTransactionStatus: statusRes.transaction_status,
          midtransPaymentType: statusRes.payment_type,
          bookingSynced: true,
        });
        if (!updated) {
          return { outcome: 'PAID', reason: 'PAYMENT_CONCURRENTLY_PAID' };
        }
        return { outcome: 'EXPIRED', reason: 'MIDTRANS_ALREADY_EXPIRED' };
      }

      // Still pending at Midtrans -> explicitly expire on Midtrans first
      const expireRes = await midtransClient.expireTransaction(orderId);
      if (expireRes.conflict412) {
        // 412 could mean customer paid in the exact millisecond before /expire -> re-verify!
        const recheck = await midtransClient.getTransactionStatus(orderId);
        const recheckMapped = recheck.notFound
          ? 'EXPIRED'
          : mapMidtransStatus(recheck.transaction_status, recheck.fraud_status);

        if (recheckMapped === 'PAID') {
          await paymentRepository.markStatus(payment.id, {
            status: 'PAID',
            midtransTransactionStatus: recheck.transaction_status,
            midtransPaymentType: recheck.payment_type,
            bookingSynced: true,
            setPaidAt: true,
          });
          return { outcome: 'PAID', reason: 'MIDTRANS_SETTLED_DURING_EXPIRE' };
        }
      }

      const updated = await paymentRepository.markStatus(payment.id, {
        status: 'EXPIRED',
        midtransTransactionStatus: 'expire',
        midtransPaymentType: statusRes.payment_type,
        bookingSynced: true,
      });
      if (!updated) {
        return { outcome: 'PAID', reason: 'PAYMENT_CONCURRENTLY_PAID' };
      }
      return { outcome: 'EXPIRED', reason: 'MIDTRANS_EXPIRED_BY_CRON' };
    },

    async getOwnerReport({ ownerId, dari, sampai }) {
      if (!isValidDateString(dari) || !isValidDateString(sampai)) {
        throw badRequest('Format tanggal dari/sampai harus YYYY-MM-DD.', 'INVALID_DATE_RANGE');
      }
      if (sampai < dari) {
        throw badRequest('Tanggal sampai tidak boleh lebih awal dari tanggal dari.', 'INVALID_DATE_RANGE');
      }

      const startIso = buildWibIso(dari, 0);
      const endExclusiveIso = buildWibIso(sampai, 24);
      return paymentRepository.getOwnerReport({ ownerId, startIso, endExclusiveIso });
    },
  };
}
