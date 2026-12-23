import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countCompletedTripsToday,
  getGeolocationFailure,
  getNextActiveRide,
  getRecordedRiderEarnings,
  getRiderEarningsSummary,
  shouldResumeRiderLocation
} from '../src/rider-dashboard-utils.js';

test('selects the next unfinished assigned ride in saved route order', () => {
  const stops = [
    { id: 'later', dispatchStatus: 'RIDER_ACCEPTED', routeSequence: 3 },
    { id: 'completed', dispatchStatus: 'DELIVERED', routeSequence: 1 },
    { id: 'next', dispatchStatus: 'HEADING_TO_PICKUP', routeSequence: 2 },
    { id: 'cancelled', dispatchStatus: 'CANCELLED', routeSequence: 4 }
  ];

  assert.equal(getNextActiveRide(stops, 'completed')?.id, 'next');
  assert.equal(getNextActiveRide([{ id: 'done', status: 'COMPLETED' }], 'done'), null);
});

test('summarizes only recorded earnings from completed deliveries', () => {
  const now = new Date(2026, 11, 2, 19, 0);
  const stops = [
    { status: 'DELIVERED', deliveredAt: new Date(2026, 11, 2, 8, 0).toISOString(), riderEarningsNgn: '2150' },
    { dispatchStatus: 'COMPLETED', deliveredAt: new Date(2026, 11, 1, 10, 0).toISOString(), riderEarningsNgn: 3400 },
    { status: 'DELIVERED', deliveredAt: new Date(2026, 11, 2, 9, 0).toISOString() },
    { status: 'IN_PROGRESS', deliveredAt: new Date(2026, 11, 2, 10, 0).toISOString(), riderEarningsNgn: 900 },
    { status: 'DELIVERED', deliveredAt: 'invalid-date', riderEarningsNgn: 1200 }
  ];

  const summary = getRiderEarningsSummary(stops, now);

  assert.equal(summary.totalRecordedNgn, 5550);
  assert.equal(summary.todayRecordedNgn, 2150);
  assert.equal(summary.weekRecordedNgn, 5550);
  assert.equal(summary.completedTrips.length, 3);
  assert.equal(summary.tripsWithRecordedEarnings, 2);
  assert.equal(summary.tripsMissingEarnings, 1);
  assert.equal(summary.weekly[1].recordedNgn, 3400);
  assert.equal(summary.weekly[2].trips, 1);
});

test('ignores absent, negative, and non-numeric rider earnings', () => {
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: null }), null);
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: -1 }), null);
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: 'not-money' }), null);
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: ' ' }), null);
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: true }), null);
  assert.equal(getRecordedRiderEarnings({ riderEarningsNgn: '0' }), 0);
});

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

test('keeps raw iOS GPS provider errors out of rider-facing messages', () => {
  const result = getGeolocationFailure({
    code: 0,
    message: 'The operation could not be completed. (kCLErrorDomain error 0.)'
  });

  assert.equal(result.retryable, true);
  assert.match(result.message, /GPS fix/);
  assert.doesNotMatch(result.message, /kCLErrorDomain/);
});

test('distinguishes blocked location permission from a retryable GPS timeout', () => {
  assert.equal(getGeolocationFailure({ code: 1 }).retryable, false);
  assert.equal(getGeolocationFailure({ code: 3 }).retryable, true);
});

test('resumes live location only for an opted-in rider after reload', () => {
  const session = {
    role: 'DRIVER',
    riderId: 'rider-1',
    isPreviewSession: false,
    isGpsActive: false,
    hasOptedIn: true,
    attemptedRiderId: ''
  };

  assert.equal(shouldResumeRiderLocation(session), true);
  assert.equal(shouldResumeRiderLocation({ ...session, hasOptedIn: false }), false);
  assert.equal(shouldResumeRiderLocation({ ...session, role: 'ADMIN' }), false);
  assert.equal(shouldResumeRiderLocation({ ...session, isPreviewSession: true }), false);
  assert.equal(shouldResumeRiderLocation({ ...session, attemptedRiderId: 'rider-1' }), false);
});
