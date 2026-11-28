BEGIN;

CREATE TABLE delivery_verification_codes (
  delivery_id TEXT PRIMARY KEY
    REFERENCES dispatch_deliveries(delivery_id) ON DELETE CASCADE,
  code_hash CHAR(64) NOT NULL,
  recipient_phone_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  failed_attempts SMALLINT NOT NULL DEFAULT 0
    CHECK (failed_attempts BETWEEN 0 AND 5),
  send_count SMALLINT NOT NULL DEFAULT 0
    CHECK (send_count BETWEEN 0 AND 5),
  last_sent_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX delivery_verification_codes_expiry_idx
  ON delivery_verification_codes (expires_at)
  WHERE verified_at IS NULL;

COMMIT;
