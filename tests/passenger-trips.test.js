import assert from 'node:assert/strict';
import test from 'node:test';
import { assertPassengerTripTransition } from '../server/passenger-trips.js';

test('passenger trip status transitions allow the booking lifecycle', () => {
  const transitions = [
    ['REQUESTED', 'SEARCHING'],
    ['SEARCHING', 'DRIVER_ASSIGNED'],
    ['DRIVER_ASSIGNED', 'DRIVER_ACCEPTED'],
    ['DRIVER_ACCEPTED', 'DRIVER_EN_ROUTE'],
    ['DRIVER_EN_ROUTE', 'DRIVER_ARRIVED'],
    ['DRIVER_ARRIVED', 'IN_PROGRESS'],
    ['IN_PROGRESS', 'COMPLETED']
  ];

  transitions.forEach(([currentStatus, nextStatus]) => {
    assert.doesNotThrow(() => assertPassengerTripTransition(currentStatus, nextStatus));
  });
});

test('passenger trip status transitions reject invalid, skipped, and terminal changes', () => {
  assert.throws(
    () => assertPassengerTripTransition('SEARCHING', 'IN_PROGRESS'),
    /cannot move from SEARCHING to IN_PROGRESS/
  );
  assert.throws(
    () => assertPassengerTripTransition('COMPLETED', 'SEARCHING'),
    /cannot move from COMPLETED to SEARCHING/
  );
  assert.throws(
    () => assertPassengerTripTransition('UNKNOWN', 'SEARCHING'),
    /status is invalid/
  );
});
