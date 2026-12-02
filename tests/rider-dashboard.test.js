import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countCompletedTripsToday,
  getGeolocationFailure
} from '../src/rider-dashboard-utils.js';

test('counts only this rider’s completed deliveries from the local calendar day', () => {
  const now = new Date(2026, 11, 2, 19, 0);
  const stops = [
    { status: 'DELIVERED', deliveredAt: new Date(2026, 11, 2, 8, 0).toISOString() },
    { dispatchStatus: 'COMPLETED', deliveredAt: new Date(2026, 11, 2, 10, 0).toISOString() },
    { status: 'IN_PROGRESS', deliveredAt: new Date(2026, 11, 2, 12, 0).toISOString() },
    { status: 'DELIVERED', deliveredAt: new Date(2026, 11, 1, 23, 59).toISOString() },
    { status: 'DELIVERED' }
  ];

  assert.equal(countCompletedTripsToday(stops, now), 2);
});

test('maps iOS location provider errors to actionable, retryable guidance', () => {
  const result = getGeolocationFailure({ code: 2, message: 'kCLErrorDomain error 0.' });

  assert.equal(result.retryable, true);
  assert.equal(result.status, 'Waiting for GPS');
  assert.match(result.message, /Location Services/);
  assert.doesNotMatch(result.message, /kCLErrorDomain/);
});

test('distinguishes blocked location permission from a retryable GPS timeout', () => {
  assert.equal(getGeolocationFailure({ code: 1 }).retryable, false);
  assert.equal(getGeolocationFailure({ code: 3 }).retryable, true);
});
