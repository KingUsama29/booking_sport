import { badRequest, forbidden, notFound, parseTimeToMinutes } from '@booking-sport/shared';

function assertValidTimeWindow(startStr, endStr, label) {
  if (parseTimeToMinutes(endStr) <= parseTimeToMinutes(startStr)) {
    throw badRequest(`${label}: jam selesai (${endStr}) harus lebih besar dari jam mulai (${startStr}).`, 'INVALID_TIME_WINDOW');
  }
}

export function createVenueService(venueRepository) {
  return {
    async createVenue(ownerId, payload) {
      assertValidTimeWindow(payload.jam_buka, payload.jam_tutup, 'Jam operasional venue');
      return venueRepository.createVenue({
        ownerId,
        nama: payload.nama.trim(),
        alamat: payload.alamat.trim(),
        kota: payload.kota.trim(),
        jamBuka: payload.jam_buka,
        jamTutup: payload.jam_tutup,
      });
    },

    async listVenues(filters) {
      return venueRepository.listVenues(filters);
    },

    async updateVenue(ownerId, venueId, updates) {
      const existing = await venueRepository.findVenueById(venueId);
      if (!existing) {
        throw notFound('Venue tidak ditemukan.', 'VENUE_NOT_FOUND');
      }
      if (existing.owner_id !== ownerId) {
        throw forbidden('Anda bukan pemilik venue ini.', 'NOT_VENUE_OWNER');
      }

      const nextBuka = updates.jam_buka ?? existing.jam_buka;
      const nextTutup = updates.jam_tutup ?? existing.jam_tutup;
      assertValidTimeWindow(nextBuka, nextTutup, 'Jam operasional venue');

      return venueRepository.updateVenue(venueId, updates);
    },

    async createField(ownerId, payload) {
      assertValidTimeWindow(payload.tariff.peak_start, payload.tariff.peak_end, 'Jam ramai (peak hours)');

      if (payload.venue_id) {
        const venue = await venueRepository.findVenueById(payload.venue_id);
        if (!venue) {
          throw notFound('Venue tidak ditemukan.', 'VENUE_NOT_FOUND');
        }
        if (venue.owner_id !== ownerId) {
          throw forbidden('Anda hanya bisa menambahkan lapangan pada venue milik sendiri.', 'NOT_VENUE_OWNER');
        }
      } else if (payload.venue) {
        assertValidTimeWindow(payload.venue.jam_buka, payload.venue.jam_tutup, 'Jam operasional venue');
      } else {
        throw badRequest('Harus menyertakan venue_id atau objek venue baru.', 'VENUE_REQUIRED');
      }

      return venueRepository.createFieldWithTariff({
        ownerId,
        venueId: payload.venue_id || null,
        inlineVenue: payload.venue || null,
        nama: payload.nama.trim(),
        jenis: payload.jenis,
        tariff: payload.tariff,
      });
    },

    async listFields(filters) {
      return venueRepository.listFields(filters);
    },

    async getFieldById(fieldId) {
      const field = await venueRepository.findFieldById(fieldId);
      if (!field) {
        throw notFound('Lapangan tidak ditemukan.', 'FIELD_NOT_FOUND');
      }
      return field;
    },

    async updateField(ownerId, fieldId, payload) {
      const existing = await venueRepository.findFieldById(fieldId);
      if (!existing) {
        throw notFound('Lapangan tidak ditemukan.', 'FIELD_NOT_FOUND');
      }
      if (existing.owner_id !== ownerId) {
        throw forbidden('Anda hanya bisa mengubah lapangan milik sendiri.', 'NOT_FIELD_OWNER');
      }

      if (payload.tariff) {
        const nextPeakStart = payload.tariff.peak_start ?? existing.tariff.peak_start;
        const nextPeakEnd = payload.tariff.peak_end ?? existing.tariff.peak_end;
        assertValidTimeWindow(nextPeakStart, nextPeakEnd, 'Jam ramai (peak hours)');
      }

      if (payload.jam_buka || payload.jam_tutup) {
        const nextBuka = payload.jam_buka ?? existing.venue.jam_buka;
        const nextTutup = payload.jam_tutup ?? existing.venue.jam_tutup;
        assertValidTimeWindow(nextBuka, nextTutup, 'Jam operasional venue');
      }

      const fieldUpdates = {};
      if (payload.nama !== undefined) fieldUpdates.nama = payload.nama.trim();
      if (payload.jenis !== undefined) fieldUpdates.jenis = payload.jenis;
      if (payload.is_active !== undefined) fieldUpdates.is_active = payload.is_active;

      const venueUpdates = {};
      if (payload.jam_buka !== undefined) venueUpdates.jam_buka = payload.jam_buka;
      if (payload.jam_tutup !== undefined) venueUpdates.jam_tutup = payload.jam_tutup;

      return venueRepository.updateFieldAndTariff(fieldId, existing.venue_id, {
        fieldUpdates,
        tariffUpdates: payload.tariff || {},
        venueUpdates,
      });
    },

    async deleteField(ownerId, fieldId) {
      const existing = await venueRepository.findFieldById(fieldId);
      if (!existing) {
        throw notFound('Lapangan tidak ditemukan.', 'FIELD_NOT_FOUND');
      }
      if (existing.owner_id !== ownerId) {
        throw forbidden('Anda hanya bisa menonaktifkan lapangan milik sendiri.', 'NOT_FIELD_OWNER');
      }
      return venueRepository.deactivateField(fieldId);
    },

    async listOwnerFieldsInternal(ownerId) {
      return venueRepository.listFields({ ownerId, includeInactive: true });
    },
  };
}

