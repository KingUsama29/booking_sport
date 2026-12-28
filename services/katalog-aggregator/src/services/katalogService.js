import {
  badRequest,
  formatHour,
  isValidDateString,
  parseTimeToMinutes,
  serviceUnavailable,
} from '@booking-sport/shared';

function buildOperatingHours(jamBuka, jamTutup) {
  const openHour = Math.floor(parseTimeToMinutes(jamBuka) / 60);
  const closeHour = Math.floor(parseTimeToMinutes(jamTutup) / 60);
  const hours = [];
  for (let h = openHour; h < closeHour; h += 1) {
    hours.push(h);
  }
  return hours;
}

export function createKatalogService({ venueClient, bookingClient, pricingClient, logger = null }) {
  return {
    async getKatalog({ tanggal, jenis, kota, requestId }) {
      if (!isValidDateString(tanggal)) {
        throw badRequest('Parameter tanggal wajib berformat YYYY-MM-DD.', 'INVALID_DATE');
      }

      // 1. Fetch active matching fields from venue-service (core dependency)
      const venueParams = new URLSearchParams();
      if (jenis) venueParams.set('jenis', jenis);
      if (kota) venueParams.set('kota', kota);
      const qs = venueParams.toString() ? `?${venueParams.toString()}` : '';

      let fields;
      try {
        const venueRes = await venueClient.get(`/fields${qs}`, { requestId });
        fields = venueRes.data?.data || [];
      } catch (_err) {
        throw serviceUnavailable('Data lapangan dari Venue Service sementara tidak tersedia.', 'VENUE_UNAVAILABLE');
      }

      if (fields.length === 0) {
        return {
          tanggal,
          filter: { jenis: jenis || null, kota: kota || null },
          degraded: { booking: false, pricing: false, warnings: [] },
          lapangan: [],
        };
      }

      const fieldIds = fields.map((f) => f.id);
      const degraded = { booking: false, pricing: false, warnings: [] };

      // 2. Fetch PII-free occupied slots from booking-service in <=100 UUID chunks (graceful degradation on failure)
      let occupiedByField = new Map();
      try {
        for (let i = 0; i < fieldIds.length; i += 100) {
          const chunkIds = fieldIds.slice(i, i + 100);
          const occParams = new URLSearchParams({
            tanggal,
            field_ids: chunkIds.join(','),
          });
          const occRes = await bookingClient.get(
            `/internal/bookings/occupied-slots?${occParams.toString()}`,
            { requestId }
          );
          const occupiedList = occRes.data?.data || [];
          for (const occ of occupiedList) {
            if (!occupiedByField.has(occ.field_id)) {
              occupiedByField.set(occ.field_id, []);
            }
            occupiedByField.get(occ.field_id).push(occ);
          }
        }
      } catch (err) {
        degraded.booking = true;
        degraded.warnings.push('Ketersediaan slot belum bisa dicek karena Booking Service sedang gangguan.');
        if (logger) {
          logger.warn({ err, requestId }, 'katalog-aggregator degraded: booking-service failed');
        }
      }

      // 3. Build per-field slots & batch pricing request (1 single HTTP call — anti N+1!)
      const batchItems = [];
      const draftFields = fields.map((field) => {
        const hours = buildOperatingHours(field.venue.jam_buka, field.venue.jam_tutup);
        const fieldOccupied = occupiedByField.get(field.id) || [];

        const slots = [];
        for (const hour of hours) {
          const jamMulai = formatHour(hour);
          const jamSelesai = formatHour(hour + 1);
          const key = `${field.id}:${jamMulai}`;

          if (degraded.booking) {
            // NEVER display slots as available when Booking Service failed
            slots.push({
              key,
              jam_mulai: jamMulai,
              jam_selesai: jamSelesai,
              status: 'belum bisa dicek',
              harga: null,
              dp_50: null,
              tipe_tarif: null,
            });
            batchItems.push({
              key,
              tanggal,
              jam_mulai: jamMulai,
              durasi_jam: 1,
              tariff: field.tariff,
            });
          } else {
            const isOccupied = fieldOccupied.some(
              (occ) => hour >= occ.start_hour && hour < occ.end_hour
            );
            if (!isOccupied) {
              slots.push({
                key,
                jam_mulai: jamMulai,
                jam_selesai: jamSelesai,
                status: 'tersedia',
                harga: null,
                dp_50: null,
                tipe_tarif: null,
              });
              batchItems.push({
                key,
                tanggal,
                jam_mulai: jamMulai,
                durasi_jam: 1,
                tariff: field.tariff,
              });
            }
          }
        }

        return {
          field_id: field.id,
          nama: field.nama,
          jenis: field.jenis,
          venue: {
            id: field.venue.id,
            nama: field.venue.nama,
            alamat: field.venue.alamat,
            kota: field.venue.kota,
            jam_buka: field.venue.jam_buka,
            jam_tutup: field.venue.jam_tutup,
          },
          slots,
        };
      });

      // 4. Fetch prices in ONE batched request (graceful degradation if pricing-service fails)
      let priceResults = {};
      if (batchItems.length > 0) {
        try {
          // Chunk into batches of 500 max if there are very many fields
          for (let i = 0; i < batchItems.length; i += 500) {
            const chunk = batchItems.slice(i, i + 500);
            const priceRes = await pricingClient.post(
              '/pricing/calculate-batch',
              { items: chunk },
              { requestId }
            );
            Object.assign(priceResults, priceRes.data?.data?.results || {});
          }
        } catch (err) {
          degraded.pricing = true;
          degraded.warnings.push('Harga slot sementara tidak tersedia karena Pricing Service sedang gangguan.');
          if (logger) {
            logger.warn({ err, requestId }, 'katalog-aggregator degraded: pricing-service failed');
          }
        }
      }

      const lapangan = draftFields.map((entry) => ({
        field_id: entry.field_id,
        nama: entry.nama,
        jenis: entry.jenis,
        venue: entry.venue,
        slot_kosong: entry.slots.map((slot) => {
          const p = priceResults[slot.key];
          return {
            jam_mulai: slot.jam_mulai,
            jam_selesai: slot.jam_selesai,
            status: slot.status,
            harga: p ? p.total_amount : null,
            dp_50: p ? p.dp_amount : null,
            tipe_tarif: p?.breakdown?.[0]?.tipe || null,
          };
        }),
      }));

      return {
        tanggal,
        filter: { jenis: jenis || null, kota: kota || null },
        degraded,
        lapangan,
      };
    },
  };
}
