BEGIN;

DROP INDEX IF EXISTS delivery_one_active_assignment_per_rider_idx;

CREATE INDEX IF NOT EXISTS delivery_active_assignments_rider_idx
  ON delivery_assignments (rider_id)
  WHERE status = 'ACTIVE';

COMMIT;
