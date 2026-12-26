BEGIN;

CREATE TABLE passenger_ride_pricing_rules (
  rule_id SMALLINT PRIMARY KEY CHECK (rule_id = 1),
  version INTEGER NOT NULL CHECK (version > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  base_fee NUMERIC NOT NULL CHECK (base_fee BETWEEN 0 AND 1000000),
  per_kilometre NUMERIC NOT NULL CHECK (per_kilometre BETWEEN 0 AND 1000000),
  per_minute NUMERIC NOT NULL CHECK (per_minute BETWEEN 0 AND 1000000),
  additional_fee NUMERIC NOT NULL CHECK (additional_fee BETWEEN 0 AND 1000000),
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
