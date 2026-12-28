-- ============================================================================
-- 03: venue_db schema (owned by venue-service ONLY)
-- ============================================================================
\connect venue_db

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO venue_svc;

CREATE TABLE IF NOT EXISTS venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL,
  nama TEXT NOT NULL,
  alamat TEXT NOT NULL,
  kota TEXT NOT NULL,
  jam_buka TIME NOT NULL DEFAULT '08:00:00',
  jam_tutup TIME NOT NULL DEFAULT '22:00:00',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT venues_opening_hours_valid CHECK (jam_tutup > jam_buka)
);

CREATE TABLE IF NOT EXISTS fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL,
  nama TEXT NOT NULL,
  jenis TEXT NOT NULL CHECK (jenis IN ('futsal', 'badminton', 'mini_soccer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tariffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  field_id UUID NOT NULL UNIQUE REFERENCES fields(id) ON DELETE CASCADE,
  harga_reguler INTEGER NOT NULL CHECK (harga_reguler > 0),
  harga_peak INTEGER NOT NULL CHECK (harga_peak > 0),
  peak_start TIME NOT NULL DEFAULT '18:00:00',
  peak_end TIME NOT NULL DEFAULT '22:00:00',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT tariffs_peak_window_valid CHECK (peak_end > peak_start)
);

CREATE INDEX IF NOT EXISTS idx_venues_owner_id ON venues (owner_id);
CREATE INDEX IF NOT EXISTS idx_venues_kota_lower ON venues (LOWER(kota));
CREATE INDEX IF NOT EXISTS idx_fields_venue_id ON fields (venue_id);
CREATE INDEX IF NOT EXISTS idx_fields_owner_id ON fields (owner_id);
CREATE INDEX IF NOT EXISTS idx_fields_jenis_active ON fields (jenis) WHERE is_active = TRUE;

GRANT SELECT, INSERT, UPDATE ON TABLE venues, fields, tariffs TO venue_svc;

