BEGIN;

ALTER TABLE dispatch_business_batch_preferences
  ADD COLUMN pickup_radius_km SMALLINT NOT NULL DEFAULT 7
    CHECK (pickup_radius_km IN (3, 5, 7, 10));

COMMIT;
