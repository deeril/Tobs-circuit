BEGIN;

ALTER TABLE dispatch_offers
  ALTER COLUMN expires_at DROP NOT NULL;

ALTER TABLE delivery_batch_offers
  ALTER COLUMN expires_at DROP NOT NULL;

ALTER TABLE dispatch_offers
  DROP CONSTRAINT IF EXISTS dispatch_offers_search_radius_km_check;

ALTER TABLE dispatch_offers
  ADD CONSTRAINT dispatch_offers_search_radius_km_check
  CHECK (search_radius_km IN (3, 5, 7, 10));

COMMIT;
