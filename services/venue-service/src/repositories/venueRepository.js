function escapeLikePattern(value) {
  return value.trim().replace(/[\\%_]/g, '\\$&');
}

function formatTimeHHMM(pgTime) {
  if (typeof pgTime !== 'string') return pgTime;
  return pgTime.slice(0, 5);
}

function mapVenueRow(row) {
  return {
    id: row.id,
    owner_id: row.owner_id,
    nama: row.nama,
    alamat: row.alamat,
    kota: row.kota,
    jam_buka: formatTimeHHMM(row.jam_buka),
    jam_tutup: formatTimeHHMM(row.jam_tutup),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapFieldJoinRow(row) {
  return {
    id: row.field_id,
    venue_id: row.venue_id,
    owner_id: row.owner_id,
    nama: row.field_nama,
    jenis: row.jenis,
    is_active: row.is_active,
    created_at: row.field_created_at,
    updated_at: row.field_updated_at,
    venue: {
      id: row.venue_id,
      nama: row.venue_nama,
      alamat: row.alamat,
      kota: row.kota,
      jam_buka: formatTimeHHMM(row.jam_buka),
      jam_tutup: formatTimeHHMM(row.jam_tutup),
    },
    tariff: {
      harga_reguler: row.harga_reguler,
      harga_peak: row.harga_peak,
      peak_start: formatTimeHHMM(row.peak_start),
      peak_end: formatTimeHHMM(row.peak_end),
    },
  };
}

const FIELD_JOIN_SELECT = `
  SELECT
    f.id AS field_id,
    f.venue_id,
    f.owner_id,
    f.nama AS field_nama,
    f.jenis,
    f.is_active,
    f.created_at AS field_created_at,
    f.updated_at AS field_updated_at,
    v.nama AS venue_nama,
    v.alamat,
    v.kota,
    v.jam_buka,
    v.jam_tutup,
    t.harga_reguler,
    t.harga_peak,
    t.peak_start,
    t.peak_end
  FROM fields f
  INNER JOIN venues v ON v.id = f.venue_id
  INNER JOIN tariffs t ON t.field_id = f.id
`;

export function createVenueRepository(pool) {
  return {
    async createVenue({ ownerId, nama, alamat, kota, jamBuka, jamTutup }) {
      const { rows } = await pool.query(
        `INSERT INTO venues (owner_id, nama, alamat, kota, jam_buka, jam_tutup)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, owner_id, nama, alamat, kota, jam_buka, jam_tutup, created_at, updated_at`,
        [ownerId, nama, alamat, kota, jamBuka, jamTutup]
      );
      return mapVenueRow(rows[0]);
    },

    async findVenueById(venueId) {
      const { rows } = await pool.query(
        `SELECT id, owner_id, nama, alamat, kota, jam_buka, jam_tutup, created_at, updated_at
         FROM venues
         WHERE id = $1`,
        [venueId]
      );
      return rows[0] ? mapVenueRow(rows[0]) : null;
    },

    async listVenues({ kota, ownerId } = {}) {
      const conditions = [];
      const params = [];

      if (kota) {
        params.push(`%${escapeLikePattern(kota)}%`);
        conditions.push(`LOWER(kota) LIKE LOWER($${params.length}) ESCAPE '\\'`);
      }
      if (ownerId) {
        params.push(ownerId);
        conditions.push(`owner_id = $${params.length}`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await pool.query(
        `SELECT id, owner_id, nama, alamat, kota, jam_buka, jam_tutup, created_at, updated_at
         FROM venues
         ${where}
         ORDER BY created_at DESC`,
        params
      );
      return rows.map(mapVenueRow);
    },

    async updateVenue(venueId, updates) {
      const fields = [];
      const params = [];
      const mapping = {
        nama: 'nama',
        alamat: 'alamat',
        kota: 'kota',
        jam_buka: 'jam_buka',
        jam_tutup: 'jam_tutup',
      };

      for (const [key, col] of Object.entries(mapping)) {
        if (updates[key] !== undefined) {
          params.push(updates[key]);
          fields.push(`${col} = $${params.length}`);
        }
      }

      if (fields.length === 0) {
        return this.findVenueById(venueId);
      }

      params.push(venueId);
      const { rows } = await pool.query(
        `UPDATE venues
         SET ${fields.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length}
         RETURNING id, owner_id, nama, alamat, kota, jam_buka, jam_tutup, created_at, updated_at`,
        params
      );
      return rows[0] ? mapVenueRow(rows[0]) : null;
    },

    async createFieldWithTariff({ ownerId, venueId, inlineVenue, nama, jenis, tariff }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        let resolvedVenueId = venueId;
        if (!resolvedVenueId && inlineVenue) {
          const venueRes = await client.query(
            `INSERT INTO venues (owner_id, nama, alamat, kota, jam_buka, jam_tutup)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
            [
              ownerId,
              inlineVenue.nama,
              inlineVenue.alamat,
              inlineVenue.kota,
              inlineVenue.jam_buka,
              inlineVenue.jam_tutup,
            ]
          );
          resolvedVenueId = venueRes.rows[0].id;
        }

        const fieldRes = await client.query(
          `INSERT INTO fields (venue_id, owner_id, nama, jenis)
           VALUES ($1, $2, $3, $4)
           RETURNING id`,
          [resolvedVenueId, ownerId, nama, jenis]
        );
        const fieldId = fieldRes.rows[0].id;

        await client.query(
          `INSERT INTO tariffs (field_id, harga_reguler, harga_peak, peak_start, peak_end)
           VALUES ($1, $2, $3, $4, $5)`,
          [fieldId, tariff.harga_reguler, tariff.harga_peak, tariff.peak_start, tariff.peak_end]
        );

        const fullRes = await client.query(`${FIELD_JOIN_SELECT} WHERE f.id = $1`, [fieldId]);
        await client.query('COMMIT');
        return mapFieldJoinRow(fullRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async findFieldById(fieldId) {
      const { rows } = await pool.query(`${FIELD_JOIN_SELECT} WHERE f.id = $1`, [fieldId]);
      return rows[0] ? mapFieldJoinRow(rows[0]) : null;
    },

    async listFields({ jenis, kota, venueId, ownerId, includeInactive = false } = {}) {
      const conditions = [];
      const params = [];

      if (!includeInactive) {
        conditions.push('f.is_active = TRUE');
      }
      if (jenis) {
        params.push(jenis);
        conditions.push(`f.jenis = $${params.length}`);
      }
      if (kota) {
        params.push(`%${escapeLikePattern(kota)}%`);
        conditions.push(`LOWER(v.kota) LIKE LOWER($${params.length}) ESCAPE '\\'`);
      }
      if (venueId) {
        params.push(venueId);
        conditions.push(`f.venue_id = $${params.length}`);
      }
      if (ownerId) {
        params.push(ownerId);
        conditions.push(`f.owner_id = $${params.length}`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await pool.query(
        `${FIELD_JOIN_SELECT} ${where} ORDER BY v.nama ASC, f.nama ASC`,
        params
      );
      return rows.map(mapFieldJoinRow);
    },

    async updateFieldAndTariff(fieldId, venueId, { fieldUpdates, tariffUpdates, venueUpdates }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        if (fieldUpdates && Object.keys(fieldUpdates).length > 0) {
          const cols = [];
          const params = [];
          for (const key of ['nama', 'jenis', 'is_active']) {
            if (fieldUpdates[key] !== undefined) {
              params.push(fieldUpdates[key]);
              cols.push(`${key} = $${params.length}`);
            }
          }
          if (cols.length > 0) {
            params.push(fieldId);
            await client.query(
              `UPDATE fields SET ${cols.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`,
              params
            );
          }
        }

        if (tariffUpdates && Object.keys(tariffUpdates).length > 0) {
          const cols = [];
          const params = [];
          for (const key of ['harga_reguler', 'harga_peak', 'peak_start', 'peak_end']) {
            if (tariffUpdates[key] !== undefined) {
              params.push(tariffUpdates[key]);
              cols.push(`${key} = $${params.length}`);
            }
          }
          if (cols.length > 0) {
            params.push(fieldId);
            await client.query(
              `UPDATE tariffs SET ${cols.join(', ')}, updated_at = NOW() WHERE field_id = $${params.length}`,
              params
            );
          }
        }

        if (venueUpdates && Object.keys(venueUpdates).length > 0) {
          const cols = [];
          const params = [];
          for (const key of ['jam_buka', 'jam_tutup']) {
            if (venueUpdates[key] !== undefined) {
              params.push(venueUpdates[key]);
              cols.push(`${key} = $${params.length}`);
            }
          }
          if (cols.length > 0) {
            params.push(venueId);
            await client.query(
              `UPDATE venues SET ${cols.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`,
              params
            );
          }
        }

        const fullRes = await client.query(`${FIELD_JOIN_SELECT} WHERE f.id = $1`, [fieldId]);
        await client.query('COMMIT');
        return mapFieldJoinRow(fullRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async deactivateField(fieldId) {
      const { rows } = await pool.query(
        `UPDATE fields
         SET is_active = FALSE, updated_at = NOW()
         WHERE id = $1
         RETURNING id, is_active`,
        [fieldId]
      );
      return rows[0] || null;
    },
  };
}

