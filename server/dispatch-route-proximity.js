import { distanceToRouteKm } from '../src/dispatch-geo.js';

function isValidPoint(point) {
  return Number.isFinite(point?.lat) && point.lat >= -90 && point.lat <= 90
    && Number.isFinite(point?.lng) && point.lng >= -180 && point.lng <= 180;
}

export function distanceToActiveRiderRouteKm({ pickup, riderLocation, activeStops }) {
  if (!isValidPoint(pickup) || !Array.isArray(activeStops) || activeStops.length === 0) {
    return Infinity;
  }

  let minimumDistance = Infinity;
  for (const stop of activeStops) {
    const status = String(stop.dispatchStatus || stop.status || '').toUpperCase();
    const isHeadingToDestination = [
      'HEADING_TO_DESTINATION', 'ARRIVED_AT_DESTINATION', 'DELIVERED'
    ].includes(status);
    const geometry = stop.routeLegGeometry;
    if (geometry?.type === 'LineString') {
      minimumDistance = Math.min(
        minimumDistance,
        distanceToRouteKm(pickup, geometry)
      );
    }

    const target = isHeadingToDestination
      ? { lat: stop.lat, lng: stop.lng }
      : { lat: stop.pickupLat, lng: stop.pickupLng };
    if (isValidPoint(riderLocation) && isValidPoint(target)) {
      minimumDistance = Math.min(
        minimumDistance,
        distanceToRouteKm(pickup, {
          type: 'LineString',
          coordinates: [
            [riderLocation.lng, riderLocation.lat],
            [target.lng, target.lat]
          ]
        })
      );
    }
    if (!isHeadingToDestination && isValidPoint({ lat: stop.pickupLat, lng: stop.pickupLng })) {
      minimumDistance = Math.min(minimumDistance, distanceToRouteKm(pickup, {
        type: 'LineString',
        coordinates: [
          [stop.pickupLng, stop.pickupLat],
          [stop.pickupLng, stop.pickupLat]
        ]
      }));
    }
  }
  return minimumDistance;
}

export function isRiderWithinDispatchSearchRadius({
  directDistanceKm,
  routeDistanceKm,
  pickupRadiusKm,
  activeDeliveryCount = 0
}) {
  if (Number(activeDeliveryCount) > 0) return true;
  return Number(directDistanceKm) <= pickupRadiusKm
    || Number(routeDistanceKm) <= pickupRadiusKm;
}
