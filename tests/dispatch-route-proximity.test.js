import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceToActiveRiderRouteKm } from '../server/dispatch-route-proximity.js';

test('qualifies a pickup near the active route regardless of its destination', () => {
  const distance = distanceToActiveRiderRouteKm({
    pickup: { lat: 6.5, lng: 3.4 },
    riderLocation: { lat: 6.5, lng: 3.3 },
    activeStops: [{
      dispatchStatus: 'HEADING_TO_DESTINATION',
      lat: 6.6,
      lng: 3.5,
      routeLegGeometry: {
        type: 'LineString',
        coordinates: [[3.3, 6.5], [3.4, 6.5], [3.5, 6.6]]
      }
    }]
  });
  assert.ok(distance < 0.01);
});

test('returns no route match for riders without active stops or usable route geometry', () => {
  assert.equal(distanceToActiveRiderRouteKm({
    pickup: { lat: 6.5, lng: 3.4 },
    riderLocation: { lat: 6.5, lng: 3.3 },
    activeStops: []
  }), Infinity);
});
