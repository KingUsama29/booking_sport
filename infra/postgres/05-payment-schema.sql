-- ============================================================================
-- 05: payment_db schema (owned by payment-service ONLY)
-- ============================================================================
\connect payment_db

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO payment_svc;

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE,
  booking_id UUID NOT NULL UNIQUE,
  owner_id UUID NOT NULL,
  field_id UUID NOT NULL,
  user_id UUID NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'FAILED', 'NEEDS_MANUAL_REFUND')),
  midtrans_transaction_status TEXT,
  midtrans_payment_type TEXT,
  snap_token TEXT,
  redirect_url TEXT,
  booking_synced BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL,
  transaction_status TEXT,
  status_code TEXT,
  gross_amount TEXT,
  signature_valid BOOLEAN NOT NULL,
  processed_outcome TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_owner_paid_at
  ON payments (owner_id, paid_at)
  WHERE status = 'PAID';

CREATE INDEX IF NOT EXISTS idx_payments_booking_id ON payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_webhook_logs_order_id ON webhook_logs (order_id, received_at DESC);

GRANT SELECT, INSERT, UPDATE ON TABLE payments, webhook_logs TO payment_svc;

