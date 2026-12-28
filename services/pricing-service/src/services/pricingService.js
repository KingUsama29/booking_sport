import {
  badRequest,
  formatHour,
  isValidDateString,
  parseHourFromTime,
  parseTimeToMinutes,
} from '@booking-sport/shared';

export function calculatePrice({ tanggal, jam_mulai, durasi_jam, tariff }) {
  if (!isValidDateString(tanggal)) {
    throw badRequest('Tanggal tidak valid (gunakan format YYYY-MM-DD).', 'INVALID_DATE');
  }

  const startHour = parseHourFromTime(jam_mulai);
  const endHour = startHour + durasi_jam;
  if (endHour > 24) {
    throw badRequest('Durasi reservasi tidak boleh melewati pukul 24:00 WIB.', 'INVALID_DURATION');
  }

  const peakStartMinutes = parseTimeToMinutes(tariff.peak_start);
  const peakEndMinutes = parseTimeToMinutes(tariff.peak_end);
  if (peakStartMinutes % 60 !== 0 || peakEndMinutes % 60 !== 0) {
    throw badRequest('peak_start dan peak_end harus kelipatan jam bulat (HH:00).', 'INVALID_TARIFF');
  }
  if (peakEndMinutes <= peakStartMinutes) {
    throw badRequest('Rentang jam ramai (peak_start - peak_end) tidak valid.', 'INVALID_TARIFF');
  }

  const peakStartHour = peakStartMinutes / 60;
  const peakEndHour = peakEndMinutes / 60;

  let totalAmount = 0;
  const breakdown = [];

  for (let hour = startHour; hour < endHour; hour += 1) {
    const isPeak = hour >= peakStartHour && hour < peakEndHour;
    const harga = isPeak ? tariff.harga_peak : tariff.harga_reguler;
    totalAmount += harga;
    breakdown.push({
      jam: `${formatHour(hour)}-${formatHour(hour + 1)}`,
      tipe: isPeak ? 'peak' : 'reguler',
      harga,
    });
  }

  // Deterministic 50% DP rounded up to whole Rupiah for Midtrans integer gross_amount
  const dpAmount = Math.ceil(totalAmount * 0.5);
  const sisaBayarLokasi = totalAmount - dpAmount;

  return {
    tanggal,
    jam_mulai: formatHour(startHour),
    jam_selesai: formatHour(endHour),
    durasi_jam,
    total_amount: totalAmount,
    dp_amount: dpAmount,
    sisa_bayar_lokasi: sisaBayarLokasi,
    breakdown,
  };
}

export function calculateBatchPrices(items) {
  const results = {};
  for (const item of items) {
    if (Object.prototype.hasOwnProperty.call(results, item.key)) {
      throw badRequest(`Kunci batch duplikat ditemukan: ${item.key}`, 'DUPLICATE_BATCH_KEY');
    }
    results[item.key] = calculatePrice(item);
  }
  return results;
}

