import { badRequest, isValidDateString, serviceUnavailable } from '@booking-sport/shared';

export function createLaporanService({ venueClient, bookingClient, paymentClient, logger = null }) {
  return {
    async getOwnerReport({ ownerId, dari, sampai, requestId }) {
      if (!isValidDateString(dari) || !isValidDateString(sampai)) {
        throw badRequest('Parameter dari dan sampai wajib berformat YYYY-MM-DD.', 'INVALID_DATE_RANGE');
      }
      if (sampai < dari) {
        throw badRequest('Tanggal sampai tidak boleh lebih awal dari tanggal dari.', 'INVALID_DATE_RANGE');
      }

      // 1. Fetch fields owned by authenticated ownerId (from verified JWT only!)
      let ownerFields;
      try {
        const venueRes = await venueClient.get(`/internal/owners/${encodeURIComponent(ownerId)}/fields`, {
          requestId,
        });
        ownerFields = venueRes.data?.data || [];
      } catch (_err) {
        throw serviceUnavailable('Gagal mengambil daftar lapangan pemilik dari Venue Service.', 'VENUE_UNAVAILABLE');
      }

      // 2. Fetch booking stats and DP payment stats in parallel (3s timeout each)
      const params = new URLSearchParams({ owner_id: ownerId, dari, sampai }).toString();
      const [bookingOutcome, paymentOutcome] = await Promise.allSettled([
        bookingClient.get(`/internal/bookings/report?${params}`, { requestId }),
        paymentClient.get(`/internal/payments/report?${params}`, { requestId }),
      ]);

      const degraded = { booking: false, payment: false, warnings: [] };
      let bookingData = null;
      let paymentData = null;

      if (bookingOutcome.status === 'fulfilled') {
        bookingData = bookingOutcome.value.data?.data || null;
      } else {
        degraded.booking = true;
        degraded.warnings.push('Data reservasi sementara tidak dapat diambil dari Booking Service.');
        if (logger) {
          logger.warn({ err: bookingOutcome.reason, requestId }, 'laporan-aggregator: booking-service failed');
        }
      }

      if (paymentOutcome.status === 'fulfilled') {
        paymentData = paymentOutcome.value.data?.data || null;
      } else {
        degraded.payment = true;
        degraded.warnings.push('Data pendapatan DP sementara tidak dapat diambil dari Payment Service.');
        if (logger) {
          logger.warn({ err: paymentOutcome.reason, requestId }, 'laporan-aggregator: payment-service failed');
        }
      }

      if (degraded.booking && degraded.payment) {
        throw serviceUnavailable('Layanan reservasi dan pembayaran sementara tidak dapat dijangkau.', 'REPORT_UNAVAILABLE');
      }

      const bookingByField = new Map((bookingData?.per_field || []).map((b) => [b.field_id, b]));
      const paymentByField = new Map((paymentData?.per_field || []).map((p) => [p.field_id, p]));

      const perLapangan = ownerFields.map((f) => {
        const b = bookingByField.get(f.id);
        const p = paymentByField.get(f.id);
        return {
          field_id: f.id,
          nama: f.nama,
          jenis: f.jenis,
          venue_nama: f.venue?.nama || null,
          is_active: f.is_active,
          total_reservasi: bookingData ? (b?.total_reservasi ?? 0) : null,
          total_confirmed: bookingData ? (b?.total_confirmed ?? 0) : null,
          total_expired: bookingData ? (b?.total_expired ?? 0) : null,
          jam_terpakai: bookingData ? (b?.jam_terpakai ?? 0) : null,
          total_dp_diterima: paymentData ? (p?.total_dp_diterima ?? 0) : null,
          jumlah_transaksi_paid: paymentData ? (p?.jumlah_transaksi_paid ?? 0) : null,
        };
      });

      return {
        owner_id: ownerId,
        periode: { dari, sampai },
        degraded,
        ringkasan: {
          total_lapangan: ownerFields.length,
          total_reservasi: bookingData ? bookingData.total_reservasi : null,
          total_confirmed: bookingData ? bookingData.total_confirmed : null,
          total_pending: bookingData ? bookingData.total_pending : null,
          total_expired: bookingData ? bookingData.total_expired : null,
          total_jam_terpakai: bookingData ? bookingData.total_jam_terpakai : null,
          total_dp_diterima: paymentData ? paymentData.total_dp_diterima : null,
          jumlah_transaksi_paid: paymentData ? paymentData.jumlah_transaksi_paid : null,
          jumlah_perlu_refund_manual: paymentData ? paymentData.jumlah_perlu_refund_manual : null,
          total_perlu_refund_manual: paymentData ? paymentData.total_perlu_refund_manual : null,
        },
        per_lapangan: perLapangan,
      };
    },
  };
}

