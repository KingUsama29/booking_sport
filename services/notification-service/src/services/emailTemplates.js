export function escapeHtml(value) {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRupiah(amount) {
  const num = Number(amount || 0);
  return `Rp ${num.toLocaleString('id-ID')}`;
}

export function renderEmailTemplate(template, data) {
  const safeCustomer = escapeHtml(data.customer_name);
  const safeOrderId = escapeHtml(data.order_id);
  const safeVenue = escapeHtml(data.venue_name);
  const safeField = escapeHtml(data.field_name);
  const safeTanggal = escapeHtml(data.tanggal);
  const safeJam = escapeHtml(`${data.jam_mulai} - ${data.jam_selesai} WIB`);
  const safeTotal = escapeHtml(formatRupiah(data.total_amount));
  const safeDp = escapeHtml(formatRupiah(data.dp_amount));
  const safeSisa = escapeHtml(formatRupiah(Math.max(0, Number(data.total_amount) - Number(data.dp_amount))));

  if (template === 'booking_confirmed') {
    const subject = `[E-Ticket] Reservasi Dikonfirmasi - ${data.order_id}`.replace(/[\r\n]+/g, ' ');
    const text = [
      `Halo ${data.customer_name},`,
      '',
      `Pembayaran DP Anda telah diterima. Reservasi lapangan Anda kini CONFIRMED.`,
      `Order ID   : ${data.order_id}`,
      `Venue      : ${data.venue_name}`,
      `Lapangan   : ${data.field_name}`,
      `Jadwal     : ${data.tanggal} (${data.jam_mulai} - ${data.jam_selesai} WIB)`,
      `Total      : ${formatRupiah(data.total_amount)}`,
      `DP Dibayar : ${formatRupiah(data.dp_amount)}`,
      `Sisa Lokasi: ${formatRupiah(Math.max(0, Number(data.total_amount) - Number(data.dp_amount)))}`,
      '',
      'Tunjukkan e-ticket ini kepada petugas venue saat kedatangan.',
    ].join('\n');

    const html = `<!doctype html>
<html lang="id">
<body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5;">
  <h2 style="color: #059669;">E-Ticket Reservasi Lapangan (CONFIRMED)</h2>
  <p>Halo <strong>${safeCustomer}</strong>,</p>
  <p>Pembayaran DP Anda telah diterima. Berikut detail reservasi Anda:</p>
  <table cellpadding="6" cellspacing="0" border="1" style="border-collapse: collapse; border-color: #d1d5db;">
    <tr><td><strong>Order ID</strong></td><td>${safeOrderId}</td></tr>
    <tr><td><strong>Venue</strong></td><td>${safeVenue}</td></tr>
    <tr><td><strong>Lapangan</strong></td><td>${safeField}</td></tr>
    <tr><td><strong>Tanggal</strong></td><td>${safeTanggal}</td></tr>
    <tr><td><strong>Jam Main</strong></td><td>${safeJam}</td></tr>
    <tr><td><strong>Total Harga</strong></td><td>${safeTotal}</td></tr>
    <tr><td><strong>DP 50% (Lunas)</strong></td><td>${safeDp}</td></tr>
    <tr><td><strong>Sisa Bayar di Lokasi</strong></td><td>${safeSisa}</td></tr>
  </table>
  <p style="margin-top: 16px;">Tunjukkan e-ticket ini kepada petugas lapangan saat kedatangan.</p>
</body>
</html>`;

    return { subject, text, html };
  }

  if (template === 'booking_expired') {
    const subject = `[Batal Otomatis] Reservasi Kedaluwarsa - ${data.order_id}`.replace(/[\r\n]+/g, ' ');
    const text = [
      `Halo ${data.customer_name},`,
      '',
      `Reservasi lapangan Anda dibatalkan secara otomatis karena pembayaran DP tidak diterima dalam 15 menit.`,
      `Order ID : ${data.order_id}`,
      `Venue    : ${data.venue_name}`,
      `Lapangan : ${data.field_name}`,
      `Jadwal   : ${data.tanggal} (${data.jam_mulai} - ${data.jam_selesai} WIB)`,
      '',
      'Slot telah dibuka kembali. Anda dapat membuat reservasi baru jika slot masih tersedia.',
    ].join('\n');

    const html = `<!doctype html>
<html lang="id">
<body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5;">
  <h2 style="color: #dc2626;">Reservasi Dibatalkan Otomatis (EXPIRED)</h2>
  <p>Halo <strong>${safeCustomer}</strong>,</p>
  <p>Pembayaran DP tidak diterima dalam batas waktu 15 menit, sehingga reservasi berikut otomatis dibatalkan dan slot telah dibuka kembali:</p>
  <table cellpadding="6" cellspacing="0" border="1" style="border-collapse: collapse; border-color: #d1d5db;">
    <tr><td><strong>Order ID</strong></td><td>${safeOrderId}</td></tr>
    <tr><td><strong>Venue</strong></td><td>${safeVenue}</td></tr>
    <tr><td><strong>Lapangan</strong></td><td>${safeField}</td></tr>
    <tr><td><strong>Tanggal</strong></td><td>${safeTanggal}</td></tr>
    <tr><td><strong>Jam Main</strong></td><td>${safeJam}</td></tr>
  </table>
</body>
</html>`;

    return { subject, text, html };
  }

  throw new Error(`Unsupported email template: ${template}`);
}

