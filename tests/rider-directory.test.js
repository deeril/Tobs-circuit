import assert from 'node:assert/strict';
import test from 'node:test';
import { filterRiderDirectory } from '../src/rider-directory.js';

test('available rider search lists every fresh nearby available rider, not the first active rider', () => {
  const riders = [
    { id: 'active-first', isAvailable: false, isOutForDelivery: true },
    { id: 'available-second', isAvailable: true, isOutForDelivery: false },
    { id: 'stale-third', isAvailable: true, isOutForDelivery: false }
  ];

  assert.deepEqual(
    filterRiderDirectory(riders, 'AVAILABLE', new Set(['available-second'])),
    [riders[1]]
  );
});

test('rider directory retains separate out-for-delivery and full-roster filters', () => {
  const riders = [
    { id: 'active', isAvailable: false, isOutForDelivery: true },
    { id: 'available', isAvailable: true, isOutForDelivery: false }
  ];

  assert.deepEqual(
    filterRiderDirectory(riders, 'OUT_FOR_DELIVERY', new Set()),
    [riders[0]]
  );
  assert.deepEqual(
    filterRiderDirectory(riders, 'ALL', new Set()),
    riders
  );
});
