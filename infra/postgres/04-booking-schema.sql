-- ============================================================================
-- 04: booking_db schema (owned by booking-service ONLY)
-- Double-booking prevented at PostgreSQL level via btree_gist + tstzrange
-- ============================================================================
\connect booking_db

CREATE EXTENSION IF NOT EXISTS btree_gist;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO booking_svc;

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE,
  field_id UUID NOT NULL,
  owner_id UUID NOT NULL,
  user_id UUID NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  field_name TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  slot TSTZRANGE NOT NULL,
  duration_hours INTEGER NOT NULL CHECK (duration_hours >= 1),
  total_amount INTEGER NOT NULL CHECK (total_amount > 0),
  dp_amount INTEGER NOT NULL CHECK (dp_amount > 0 AND dp_amount <= total_amount),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'EXPIRED', 'FAILED')),
  payment_redirect_url TEXT,
  payment_token TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  notification_status TEXT NOT NULL DEFAULT 'NONE' CHECK (notification_status IN ('NONE', 'SENT', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bookings_slot_half_open CHECK (lower_inc(slot) AND NOT upper_inc(slot) AND NOT isempty(slot))
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'no_overlap'
      AND conrelid = 'public.bookings'::regclass
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT no_overlap
      EXCLUDE USING gist (field_id WITH =, slot WITH &&)
      WHERE (status IN ('PENDING', 'CONFIRMED'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS status_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_pending_expires_at
  ON bookings (expires_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_owner_id ON bookings (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_status_logs_booking_id ON status_logs (booking_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON TABLE bookings, status_logs TO booking_svc;

