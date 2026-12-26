import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  classifySchemaObjectCount,
  extractMigrationBody,
  migrations,
  shouldSkipMissingDispatchDatabase,
  shouldRunDispatchMigrations
} from '../scripts/migrate-dispatch.js';

test('database-less staging builds skip dispatch migrations without masking production failures', () => {
  assert.equal(shouldSkipMissingDispatchDatabase({
    VERCEL_PROJECT_PRODUCTION_URL: 'tobs-circuit-staging-tobs2.vercel.app'
  }), true);
  assert.equal(shouldSkipMissingDispatchDatabase({
    VERCEL_PROJECT_PRODUCTION_URL: 'tobs-circuit-tobs2.vercel.app'
  }), false);
});

test('dispatch migration schema checks allow absent or complete schemas only', () => {
  assert.equal(classifySchemaObjectCount(0, 4, 'test'), 'missing');
  assert.equal(classifySchemaObjectCount(4, 4, 'test'), 'complete');
  assert.throws(
    () => classifySchemaObjectCount(2, 4, 'test'),
    /partial schema \(2\/4 objects\)/
  );
});

test('migration runner removes only the outer transaction wrapper', () => {
  const sql = 'BEGIN;\nCREATE TABLE example (id TEXT);\nDO $$ BEGIN RAISE NOTICE \'ok\'; END $$;\nCOMMIT;';
  assert.equal(
    extractMigrationBody(sql, 'test'),
    'CREATE TABLE example (id TEXT);\nDO $$ BEGIN RAISE NOTICE \'ok\'; END $$;'
  );
});

test('migration runner rejects SQL without an outer transaction', () => {
  assert.throws(
    () => extractMigrationBody('CREATE TABLE example (id TEXT);', 'test'),
    /must have an outer BEGIN\/COMMIT transaction/
  );
});

test('multi-stop migration is registered for explicit production application', () => {
  assert.deepEqual(
    migrations.find(migration => migration.id === '20261127_01'),
    {
      id: '20261127_01',
      file: '20261127_01_enable_same_business_multi_stop_trips.sql',
      tables: [],
      columns: [],
      verifySchema: false
    }
  );
});

test('multi-stop waypoint package migration is registered for explicit production application', () => {
  assert.deepEqual(
    migrations.find(migration => migration.id === '20261127_02'),
    {
      id: '20261127_02',
      file: '20261127_02_allow_zero_package_multi_stop_waypoints.sql',
      tables: [],
      columns: [],
      verifySchema: false
    }
  );
});

test('delivery verification migration is registered and transaction-wrapped', async () => {
  const migration = migrations.find(item => item.id === '20261127_03');
  assert.deepEqual(migration, {
    id: '20261127_03',
    file: '20261127_03_delivery_verification_codes.sql',
    tables: ['delivery_verification_codes'],
    columns: []
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  assert.match(extractMigrationBody(sql, migration.id), /CREATE TABLE delivery_verification_codes/);
});

test('public marketplace pricing migration is registered and transaction-wrapped', async () => {
  const migration = migrations.find(item => item.id === '20261110_04');
  assert.deepEqual(migration, {
    id: '20261110_04',
    file: '20261110_04_public_driver_marketplace_and_pricing.sql',
    tables: ['platform_pricing_rules'],
    columns: [
      ['rider_dispatch_profiles', 'zone_id'],
      ['dispatch_deliveries', 'estimated_price_ngn'],
      ['dispatch_deliveries', 'pricing_rule_version'],
      ['dispatch_deliveries', 'route_distance_km'],
      ['dispatch_deliveries', 'route_duration_minutes']
    ]
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /CREATE TABLE platform_pricing_rules/);
  assert.match(body, /ADD COLUMN estimated_price_ngn NUMERIC/);
});

test('delivery code encryption migration is registered and transaction-wrapped', async () => {
  const migration = migrations.find(item => item.id === '20261127_04');
  assert.deepEqual(migration, {
    id: '20261127_04',
    file: '20261127_04_delivery_verification_code_encryption.sql',
    tables: [],
    columns: [
      ['delivery_verification_codes', 'code_ciphertext'],
      ['delivery_verification_codes', 'code_iv'],
      ['delivery_verification_codes', 'code_auth_tag']
    ]
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /ADD COLUMN code_ciphertext TEXT/);
  assert.match(body, /ADD COLUMN code_iv TEXT/);
  assert.match(body, /ADD COLUMN code_auth_tag TEXT/);
});

test('multiple active rider assignments migration removes the rider-wide unique index', async () => {
  const migration = migrations.find(item => item.id === '20261206_01');
  assert.deepEqual(migration, {
    id: '20261206_01',
    file: '20261206_01_allow_multiple_active_rider_assignments.sql',
    tables: [],
    columns: [],
    verifySchema: false
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /DROP INDEX IF EXISTS delivery_one_active_assignment_per_rider_idx/);
  assert.match(body, /CREATE INDEX IF NOT EXISTS delivery_active_assignments_rider_idx/);
});

test('queued rider offers support seven-kilometre search and indefinite expiry', async () => {
  const migration = migrations.find(item => item.id === '20261220_01');
  assert.deepEqual(migration, {
    id: '20261220_01',
    file: '20261220_01_queue_full_rider_offers_and_expand_radius.sql',
    tables: [],
    columns: [],
    verifySchema: false
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /dispatch_offers[\s\S]*ALTER COLUMN expires_at DROP NOT NULL/);
  assert.match(body, /delivery_batch_offers[\s\S]*ALTER COLUMN expires_at DROP NOT NULL/);
  assert.match(body, /CHECK \(search_radius_km IN \(3, 5, 7, 10\)\)/);
});

test('business pickup radius migration is registered and constrained to supported values', async () => {
  const migration = migrations.find(item => item.id === '20261222_01');
  assert.deepEqual(migration, {
    id: '20261222_01',
    file: '20261222_01_configurable_pickup_radius.sql',
    tables: [],
    columns: [['dispatch_business_batch_preferences', 'pickup_radius_km']]
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  assert.match(extractMigrationBody(sql, migration.id), /DEFAULT 7[\s\S]*IN \(3, 5, 7, 10\)/);
});

test('web push subscriptions migration is registered and transaction-wrapped', async () => {
  const migration = migrations.find(item => item.id === '20261226_01');
  assert.deepEqual(migration, {
    id: '20261226_01',
    file: '20261226_01_web_push_subscriptions.sql',
    tables: ['web_push_subscriptions'],
    columns: []
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  assert.match(extractMigrationBody(sql, migration.id), /CREATE TABLE web_push_subscriptions/);
});

test('passenger trips use a separate registered schema and retain status events', async () => {
  const migration = migrations.find(item => item.id === '20261225_01');
  assert.deepEqual(migration, {
    id: '20261225_01',
    file: '20261225_01_passenger_trip_foundation.sql',
    tables: ['passenger_trips', 'passenger_trip_events'],
    columns: [
      ['passenger_trips', 'ride_id'],
      ['passenger_trips', 'passenger_id'],
      ['passenger_trips', 'driver_id'],
      ['passenger_trips', 'status'],
      ['passenger_trips', 'pickup_lat'],
      ['passenger_trips', 'destination_lng'],
      ['passenger_trip_events', 'ride_id'],
      ['passenger_trip_events', 'new_status']
    ]
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /CREATE TABLE passenger_trips/);
  assert.match(body, /CREATE TABLE passenger_trip_events/);
  assert.match(body, /UNIQUE \(passenger_id, idempotency_key\)/);
});

test('passenger ride pricing is stored separately and disabled until explicitly enabled', async () => {
  const migration = migrations.find(item => item.id === '20261225_02');
  assert.deepEqual(migration, {
    id: '20261225_02',
    file: '20261225_02_passenger_ride_pricing.sql',
    tables: ['passenger_ride_pricing_rules'],
    columns: [
      ['passenger_ride_pricing_rules', 'is_enabled'],
      ['passenger_ride_pricing_rules', 'per_kilometre']
    ]
  });
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');
  const body = extractMigrationBody(sql, migration.id);
  assert.match(body, /CREATE TABLE passenger_ride_pricing_rules/);
  assert.match(body, /is_enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.doesNotMatch(body, /INSERT INTO passenger_ride_pricing_rules/);
});

test('multi-stop waypoint migration allows a route address with no package assigned directly to it', async () => {
  const migration = migrations.find(item => item.id === '20261127_02');
  const sql = await readFile(new URL(`../migrations/${migration.file}`, import.meta.url), 'utf8');

  assert.match(extractMigrationBody(sql, migration.id), /CHECK\s*\(package_count\s*>=\s*0\)/);
});

test('dispatch migrations run only for production deployments', () => {
  assert.equal(shouldRunDispatchMigrations({ NODE_ENV: 'production' }), true);
  assert.equal(shouldRunDispatchMigrations({ VERCEL_ENV: 'production' }), true);
  assert.equal(shouldRunDispatchMigrations({
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview'
  }), false);
  assert.equal(shouldRunDispatchMigrations({ NODE_ENV: 'development' }), false);
});

test('dispatch migration files have supported transaction wrappers', async () => {
  for (const file of [
    '20261109_01_dispatch_foundation.sql',
    '20261109_02_dispatch_batches_and_communications.sql',
    '20261110_03_dispatch_calls_and_message_idempotency.sql',
    '20261110_04_public_driver_marketplace_and_pricing.sql',
    '20261127_01_enable_same_business_multi_stop_trips.sql',
    '20261127_02_allow_zero_package_multi_stop_waypoints.sql',
    '20261127_03_delivery_verification_codes.sql',
    '20261127_04_delivery_verification_code_encryption.sql',
    '20261206_01_allow_multiple_active_rider_assignments.sql',
    '20261220_01_queue_full_rider_offers_and_expand_radius.sql',
    '20261222_01_configurable_pickup_radius.sql',
    '20261225_01_passenger_trip_foundation.sql',
    '20261225_02_passenger_ride_pricing.sql'
  ]) {
    const sql = await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    assert.ok(extractMigrationBody(sql, file).length > 0);
  }
});
