import assert from 'node:assert/strict';
import test from 'node:test';
import { getHistoryRiderId } from '../src/history-rider.js';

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
