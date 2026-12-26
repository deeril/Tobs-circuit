BEGIN;

CREATE TABLE passenger_trips (
  ride_id UUID PRIMARY KEY,
  passenger_id TEXT NOT NULL,
  driver_id TEXT,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED',
    'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED',
    'CANCELLED', 'NO_SHOW', 'FAILED'
  )),
  vehicle_class TEXT NOT NULL,
  passenger_count SMALLINT NOT NULL DEFAULT 1
    CHECK (passenger_count BETWEEN 1 AND 8),
  pickup_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL CHECK (pickup_lat BETWEEN -90 AND 90),
  pickup_lng DOUBLE PRECISION NOT NULL CHECK (pickup_lng BETWEEN -180 AND 180),
  destination_address TEXT NOT NULL,
  destination_lat DOUBLE PRECISION NOT NULL
    CHECK (destination_lat BETWEEN -90 AND 90),
  destination_lng DOUBLE PRECISION NOT NULL
    CHECK (destination_lng BETWEEN -180 AND 180),
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency ~ '^[A-Z]{3}$'),
  estimated_fare NUMERIC CHECK (estimated_fare IS NULL OR estimated_fare >= 0),
  final_fare NUMERIC CHECK (final_fare IS NULL OR final_fare >= 0),
  fare_quote JSONB CHECK (fare_quote IS NULL OR jsonb_typeof(fare_quote) = 'object'),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  driver_arrived_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (passenger_id, idempotency_key)
);

CREATE INDEX passenger_trip_passenger_history_idx
  ON passenger_trips (passenger_id, requested_at DESC);
CREATE INDEX passenger_trip_search_queue_idx
  ON passenger_trips (requested_at)
  WHERE status IN ('REQUESTED', 'SEARCHING');
CREATE UNIQUE INDEX passenger_one_active_trip_per_driver_idx
  ON passenger_trips (driver_id)
  WHERE driver_id IS NOT NULL
    AND status IN (
      'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED', 'DRIVER_EN_ROUTE',
      'DRIVER_ARRIVED', 'IN_PROGRESS'
    );
CREATE UNIQUE INDEX passenger_one_active_trip_per_passenger_idx
  ON passenger_trips (passenger_id)
  WHERE status IN (
    'REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED',
    'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'
  );

CREATE TABLE passenger_trip_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ride_id UUID NOT NULL REFERENCES passenger_trips(ride_id) ON DELETE CASCADE,
  previous_status TEXT CHECK (previous_status IS NULL OR previous_status IN (
    'REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED',
    'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED',
    'CANCELLED', 'NO_SHOW', 'FAILED'
  )),
  new_status TEXT NOT NULL CHECK (new_status IN (
    'REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED',
    'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED',
    'CANCELLED', 'NO_SHOW', 'FAILED'
  )),
  actor_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(details) = 'object'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX passenger_trip_events_history_idx
  ON passenger_trip_events (ride_id, occurred_at, event_id);

COMMIT;
