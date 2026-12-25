import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRiderRoutePlan,
  orderStopsByPickupAndDelivery
} from '../src/dispatch-geo.js';
import {
  getRiderAvailabilitySummary,
  hasPendingOfferCapacity,
  hasCrossBusinessDispatchConsent,
  isRiderOfferUnexpired,
  MAX_ACTIVE_RIDER_DELIVERIES,
  MAX_PENDING_RIDER_OFFERS,
  riderCanAcceptDeliveryRoute,
  riderCanCarryDeliveryRoute,
  riderCanReceiveDeliveryOffer
} from '../server/dispatch-route-capacity.js';
import { hasActiveRiderAssignment } from '../server/dispatch-assignments.js';
import { isRiderWithinDispatchSearchRadius } from '../server/dispatch-route-proximity.js';

const distance = (fromLat, fromLng, toLat, toLng) =>
  Math.hypot(toLat - fromLat, toLng - fromLng);

test('allows riders on an active route to be found outside the normal pickup radius', () => {
  assert.equal(isRiderWithinDispatchSearchRadius({
    directDistanceKm: 25,
    routeDistanceKm: 40,
    pickupRadiusKm: 7,
    activeDeliveryCount: 1
  }), true);
  assert.equal(isRiderWithinDispatchSearchRadius({
    directDistanceKm: 25,
    routeDistanceKm: 40,
    pickupRadiusKm: 7,
    activeDeliveryCount: 0
  }), false);
});

test('allows an on-route rider to receive offers while excluding unavailable idle riders', () => {
  const activeRider = { is_active: true, is_available: false };
  assert.equal(riderCanReceiveDeliveryOffer(activeRider, 'rider-on-route', null, 1), true);
  assert.equal(riderCanReceiveDeliveryOffer(activeRider, 'rider-on-route'), false);
  assert.equal(riderCanReceiveDeliveryOffer(activeRider, 'rider-on-route', 'rider-on-route'), true);
  assert.equal(riderCanReceiveDeliveryOffer(
    { is_active: false, is_available: true },
    'inactive-rider',
    'inactive-rider'
  ), false);
});

test('summarizes idle and active riders who can still receive offers', () => {
  const now = 1_000_000;
  const drivers = [
    {
      id: 'idle',
      status: 'ACTIVE',
      isAvailable: true,
      isTracking: true,
      locationUpdatedAt: new Date(now - 1_000).toISOString(),
      lat: 6.5,
      lng: 3.4
    },
    {
      id: 'busy',
      status: 'ACTIVE',
      isAvailable: true,
      isTracking: true,
      locationUpdatedAt: new Date(now - 1_000).toISOString(),
      lat: 6.5,
      lng: 3.4
    },
    {
      id: 'offline',
      status: 'ACTIVE',
      isAvailable: false,
      isTracking: true,
      locationUpdatedAt: new Date(now - 1_000).toISOString(),
      lat: 6.5,
      lng: 3.4
    },
    {
      id: 'stale',
      status: 'ACTIVE',
      isAvailable: true,
      isTracking: true,
      locationUpdatedAt: new Date(now - 90_000).toISOString(),
      lat: 6.5,
      lng: 3.4
    },
    {
      id: 'at-capacity',
      status: 'ACTIVE',
      isAvailable: true,
      isTracking: true,
      routeStopCount: MAX_ACTIVE_RIDER_DELIVERIES,
      locationUpdatedAt: new Date(now - 1_000).toISOString(),
      lat: 6.5,
      lng: 3.4
    }
  ];
  const stops = [{
    assignedDriverId: 'busy',
    dispatchStatus: 'HEADING_TO_DESTINATION'
  }];

  assert.deepEqual(getRiderAvailabilitySummary(drivers, stops, now), {
    online: 4,
    available: 2,
    idle: 1,
    onActiveRide: 1
  });
});

test('requires rider and every business to opt in to combined cross-business batches', () => {
  const rider = { acceptsCrossBusinessBatches: true };
  const isBusinessOptedIn = businessId => businessId !== 'business-without-consent';

  assert.equal(hasCrossBusinessDispatchConsent(
    { acceptsCrossBusinessBatches: false },
    ['business-a', 'business-a'],
    () => false
  ), true);
  assert.equal(hasCrossBusinessDispatchConsent(
    { acceptsCrossBusinessBatches: false },
    ['business-a', 'business-b'],
    () => true
  ), false);
  assert.equal(hasCrossBusinessDispatchConsent(
    rider,
    ['business-a', 'business-b'],
    isBusinessOptedIn
  ), true);
  assert.equal(hasCrossBusinessDispatchConsent(
    rider,
    ['business-a', 'business-without-consent'],
    isBusinessOptedIn
  ), false);
  assert.equal(hasCrossBusinessDispatchConsent(
    rider,
    ['business-a', ''],
    isBusinessOptedIn
  ), false);
});

test('allows active riders to accept separate offers from different businesses within capacity', () => {
  const rider = { acceptsCrossBusinessBatches: false };
  const activeStops = [{ ownerAdminId: 'business-a', packages: 1 }];
  const atCapacityStops = Array.from({ length: MAX_ACTIVE_RIDER_DELIVERIES }, () => ({
    ownerAdminId: 'business-a',
    packages: 1
  }));
  assert.equal(riderCanCarryDeliveryRoute(rider, [{ packages: 1 }]), true);
  assert.equal(riderCanAcceptDeliveryRoute(
    rider,
    activeStops,
    [{ packages: 1 }]
  ), true);
  assert.equal(riderCanAcceptDeliveryRoute(rider, atCapacityStops, [{ packages: 1 }]), false);
  assert.equal(hasPendingOfferCapacity(MAX_PENDING_RIDER_OFFERS - 1), true);
  assert.equal(hasPendingOfferCapacity(MAX_PENDING_RIDER_OFFERS), false);
  const now = 1_000_000;
  const offer = {
    expiresAt: null,
    expiresAtByRider: {
      queued: null,
      timed: new Date(now + 1_000).toISOString()
    }
  };
  assert.equal(isRiderOfferUnexpired(offer, 'queued', now), true);
  assert.equal(isRiderOfferUnexpired(offer, 'timed', now + 2_000), false);
});

test('orders a rider route by full pickup and delivery legs from the rider location', () => {
  const stops = [
    { id: 'long-delivery', pickupLat: 0, pickupLng: 2, lat: 0, lng: 20 },
    { id: 'short-delivery', pickupLat: 0, pickupLng: 5, lat: 0, lng: 6 },
    { id: 'next-nearest', pickupLat: 0, pickupLng: 10, lat: 0, lng: 12 }
  ];

  const ordered = orderStopsByPickupAndDelivery(stops, { lat: 0, lng: 0 }, distance);

  assert.deepEqual(ordered.map(stop => stop.id), ['short-delivery', 'next-nearest', 'long-delivery']);
  assert.deepEqual(stops.map(stop => stop.id), ['long-delivery', 'short-delivery', 'next-nearest']);
});

test('keeps rider routes independent and leaves unlocated stops in their original order', () => {
  const riderOneStops = [
    { id: 'one-near-east', pickupLat: 0, pickupLng: 1, lat: 0, lng: 2 },
    { id: 'one-near-west', pickupLat: 0, pickupLng: -1, lat: 0, lng: -2 },
    { id: 'one-unlocated' }
  ];
  const riderTwoStops = [
    { id: 'two-near-east', pickupLat: 0, pickupLng: 1, lat: 0, lng: 2 },
    { id: 'two-near-west', pickupLat: 0, pickupLng: -1, lat: 0, lng: -2 }
  ];

  const riderOneRoute = orderStopsByPickupAndDelivery(riderOneStops, { lat: 0, lng: -3 }, distance);
  const riderTwoRoute = orderStopsByPickupAndDelivery(riderTwoStops, { lat: 0, lng: 3 }, distance);

  assert.deepEqual(riderOneRoute.map(stop => stop.id), ['one-near-west', 'one-near-east', 'one-unlocated']);
  assert.deepEqual(riderTwoRoute.map(stop => stop.id), ['two-near-east', 'two-near-west']);
});

test('builds numbered road-route waypoints per rider and advances past completed deliveries', () => {
  const stops = [
    {
      id: 'rider-one-done', assignedDriverId: 'rider-one',
      dispatchStatus: 'RIDER_ACCEPTED', status: 'DELIVERED', lat: 0, lng: 1
    },
    {
      id: 'rider-two-stop', assignedDriverId: 'rider-two', dispatchStatus: 'RIDER_ACCEPTED',
      pickupLat: 1, pickupLng: 1, lat: 1, lng: 2
    },
    {
      id: 'rider-one-active', assignedDriverId: 'rider-one', dispatchStatus: 'HEADING_TO_DESTINATION',
      pickupLat: 0, pickupLng: 2, lat: 0, lng: 3
    },
    {
      id: 'rider-one-next', assignedDriverId: 'rider-one', dispatchStatus: 'RIDER_ACCEPTED',
      pickupLat: 0, pickupLng: 4, lat: 0, lng: 5
    }
  ];

  const plan = buildRiderRoutePlan(stops, 'rider-one');

  assert.deepEqual(plan.stops.map(stop => [stop.id, stop.routeNumber, stop.routeCompleted]), [
    ['rider-one-done', 1, true],
    ['rider-one-active', 2, false],
    ['rider-one-next', 3, false]
  ]);
  assert.deepEqual(plan.remainingStops.map(stop => stop.id), ['rider-one-active', 'rider-one-next']);
  assert.deepEqual(plan.waypoints.map(waypoint => [waypoint.stopId, waypoint.kind, waypoint.label]), [
    ['rider-one-active', 'delivery', 'Delivery 2'],
    ['rider-one-next', 'pickup', 'Pickup 3'],
    ['rider-one-next', 'delivery', 'Delivery 3']
  ]);
  assert.equal(plan.waypoints[0].address, 'Delivery');
  assert.equal(plan.waypoints[2].address, 'Delivery');
});

test('checks package count and weight against whole-trip totals', () => {
  const stops = [
    { packages: 2, packageWeightKg: 3.5, packageSize: 'MEDIUM' },
    { packages: 3, packageWeightKg: null, packageSize: 'MEDIUM' }
  ];

  assert.equal(riderCanCarryDeliveryRoute({
    maxPackageCount: 5,
    maxPackageWeightKg: 3.5,
    maxPackageSize: 'MEDIUM'
  }, stops), true);
  assert.equal(riderCanCarryDeliveryRoute({
    maxPackageCount: 4,
    maxPackageWeightKg: 3.5,
    maxPackageSize: 'MEDIUM'
  }, stops), false);
  assert.equal(riderCanCarryDeliveryRoute({
    maxPackageCount: 5,
    maxPackageWeightKg: 3,
    maxPackageSize: 'MEDIUM'
  }, stops), false);
});

test('allows additional active deliveries only within the stop and rider capacity limits', () => {
  const rider = {
    maxPackageCount: 10,
    maxPackageWeightKg: 20,
    maxPackageSize: 'LARGE'
  };
  const activeStops = Array.from({ length: MAX_ACTIVE_RIDER_DELIVERIES - 1 }, (_, index) => ({
    id: `active-${index}`,
    packages: 1,
    packageWeightKg: 2,
    packageSize: 'SMALL'
  }));
  const incomingStop = {
    id: 'incoming',
    packages: 1,
    packageWeightKg: 2,
    packageSize: 'MEDIUM'
  };

  assert.equal(riderCanAcceptDeliveryRoute(rider, activeStops, [incomingStop]), true);
  assert.equal(riderCanAcceptDeliveryRoute(rider, [...activeStops, incomingStop], [incomingStop]), false);
  assert.equal(riderCanAcceptDeliveryRoute({ ...rider, maxPackageCount: 4 }, activeStops, [incomingStop]), false);
});

test('counts trip packages once across multiple delivery waypoints', () => {
  const stops = [
    { packages: 1, packageWeightKg: 1, packageSize: 'SMALL' },
    { packages: 0, packageWeightKg: null, packageSize: 'SMALL' },
    { packages: 0, packageWeightKg: null, packageSize: 'SMALL' }
  ];

  assert.equal(riderCanCarryDeliveryRoute({
    maxPackageCount: 1,
    maxPackageWeightKg: 1,
    maxPackageSize: 'SMALL'
  }, stops), true);
  assert.equal(riderCanCarryDeliveryRoute({
    maxPackageCount: 0,
    maxPackageWeightKg: 1,
    maxPackageSize: 'SMALL'
  }, stops), false);
});

test('rejects a route when its largest item exceeds the rider size limit', () => {
  const stops = [
    { packages: 1, packageSize: 'SMALL' },
    { packages: 1, packageSize: 'LARGE' }
  ];

  assert.equal(riderCanCarryDeliveryRoute({ maxPackageSize: 'MEDIUM' }, stops), false);
  assert.equal(riderCanCarryDeliveryRoute({ maxPackageSize: 'LARGE' }, stops), true);
  assert.equal(riderCanCarryDeliveryRoute({}, stops), true);
});

test('terminal stops do not remain active through stale assignment records', () => {
  const assignments = [{
    deliveryId: 'completed-stop',
    riderId: 'rider-1',
    status: 'ACTIVE'
  }];
  const stops = [{
    id: 'completed-stop',
    assignedDriverId: 'rider-1',
    dispatchStatus: 'DELIVERED'
  }];

  assert.equal(hasActiveRiderAssignment(assignments, stops, 'rider-1'), false);
});