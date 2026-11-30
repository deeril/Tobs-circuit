import assert from 'node:assert/strict';
import test from 'node:test';
import { getHistoryRiderId } from '../src/history-rider.js';
import { getRiderTrackingStop } from '../src/history-tracking.js';

test('history uses the current rider assignment first', () => {
  assert.equal(getHistoryRiderId({
    assignedDriverId: 'current-rider',
    lastAssignedDriverId: 'previous-rider',
    status: 'DELIVERED'
  }), 'current-rider');
});

test('delivered rides can use their retained last rider assignment', () => {
  assert.equal(getHistoryRiderId({
    assignedDriverId: '',
    lastAssignedDriverId: 'previous-rider',
    dispatchStatus: 'UNASSIGNED',
    status: 'DELIVERED'
  }), 'previous-rider');
});

test('a confirmed historical link takes priority over an old assignment field', () => {
  assert.equal(getHistoryRiderId({
    assignedDriverId: 'stale-rider',
    lastAssignedDriverId: 'confirmed-rider',
    historicalRiderLinkedAt: '2026-11-29T12:00:00.000Z',
    status: 'DELIVERED'
  }), 'confirmed-rider');
});

test('pending rides are not attributed to a previously assigned rider', () => {
  assert.equal(getHistoryRiderId({
    assignedDriverId: '',
    lastAssignedDriverId: 'previous-rider',
    dispatchStatus: 'UNASSIGNED'
  }), '');
});

test('rider tracking opens the most recent active assigned stop first', () => {
  const stops = [
    { id: 'old', assignedDriverId: 'rider-1', status: 'DELIVERED', updatedAt: '2026-11-28T10:00:00Z' },
    { id: 'active-old', assignedDriverId: 'rider-1', status: 'PENDING', updatedAt: '2026-11-29T10:00:00Z' },
    { id: 'active-new', assignedDriverId: 'rider-1', status: 'HEADING_TO_DESTINATION', updatedAt: '2026-11-30T10:00:00Z' }
  ];

  assert.equal(getRiderTrackingStop(stops, 'rider-1').id, 'active-new');
});

test('rider tracking falls back to the latest linked historical stop', () => {
  const stops = [
    { id: 'old', lastAssignedDriverId: 'rider-1', status: 'DELIVERED', updatedAt: '2026-11-28T10:00:00Z' },
    { id: 'latest', lastAssignedDriverId: 'rider-1', status: 'DELIVERED', updatedAt: '2026-11-30T10:00:00Z' }
  ];

  assert.equal(getRiderTrackingStop(stops, 'rider-1').id, 'latest');
  assert.equal(getRiderTrackingStop(stops, 'missing'), null);
});
