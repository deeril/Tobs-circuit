function packageSizeRank(size) {
  return ({
    SMALL: 1,
    MEDIUM: 2,
    LARGE: 3
  }[String(size || '').toUpperCase()] || 0);
}

export const MAX_ACTIVE_RIDER_DELIVERIES = 10;
export const MAX_PENDING_RIDER_OFFERS = 2;

const TERMINAL_DELIVERY_STATUSES = new Set([
  'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
]);

export function getRiderAvailabilitySummary(drivers, stops, now = Date.now()) {
  const activeDeliveryCounts = new Map();
  for (const stop of stops) {
    const status = String(stop.dispatchStatus || stop.status || '').toUpperCase();
    if (!stop.assignedDriverId || TERMINAL_DELIVERY_STATUSES.has(status)) continue;
    activeDeliveryCounts.set(
      stop.assignedDriverId,
      (activeDeliveryCounts.get(stop.assignedDriverId) || 0) + 1
    );
  }

  const summary = { online: 0, available: 0, idle: 0, onActiveRide: 0 };
  for (const driver of drivers) {
    const updatedAt = new Date(driver.locationUpdatedAt || '').getTime();
    const locationIsFresh = driver.isTracking === true
      && Number.isFinite(updatedAt)
      && now >= updatedAt
      && now - updatedAt < 90_000
      && Number.isFinite(driver.lat)
      && Number.isFinite(driver.lng)
      && Math.abs(driver.lat) <= 90
      && Math.abs(driver.lng) <= 180;
    if (!locationIsFresh) continue;
    summary.online += 1;

    if (driver.status !== 'ACTIVE'
      || driver.driverProfileComplete === false
      || driver.isAvailable !== true) continue;

    const activeDeliveryCount = Math.max(
      Number(driver.activeDeliveryCount) || 0,
      Number(driver.routeStopCount) || 0,
      activeDeliveryCounts.get(driver.id) || 0
    );
    if (activeDeliveryCount >= MAX_ACTIVE_RIDER_DELIVERIES) continue;

    summary.available += 1;
    if (activeDeliveryCount === 0) summary.idle += 1;
    else summary.onActiveRide += 1;
  }
  return summary;
}

export function riderCanCarryDeliveryRoute(rider, stops) {
  const totalPackages = stops.reduce((total, stop) =>
    total + Number(stop.packages ?? stop.package_count ?? 0), 0);
  const totalWeightKg = stops.reduce((total, stop) =>
    total + Number(stop.packageWeightKg ?? stop.package_weight_kg ?? 0), 0);
  const rawMaxPackageCount = rider.maxPackageCount ?? rider.max_package_count;
  const rawMaxPackageWeightKg = rider.maxPackageWeightKg ?? rider.max_package_weight_kg;
  const maxPackageCount = rawMaxPackageCount == null ? null : Number(rawMaxPackageCount);
  const maxPackageWeightKg = rawMaxPackageWeightKg == null ? null : Number(rawMaxPackageWeightKg);
  const maxPackageSize = rider.maxPackageSize ?? rider.max_package_size;
  const requestedSize = Math.max(...stops.map(stop =>
    packageSizeRank(stop.packageSize ?? stop.package_size)));

  return (!Number.isInteger(maxPackageCount) || totalPackages <= maxPackageCount)
    && (maxPackageWeightKg === null || !Number.isFinite(maxPackageWeightKg)
      || totalWeightKg <= maxPackageWeightKg)
    && (!requestedSize || !packageSizeRank(maxPackageSize)
      || requestedSize <= packageSizeRank(maxPackageSize));
}

export function riderCanAcceptDeliveryRoute(rider, activeStops, incomingStops) {
  if (!Array.isArray(activeStops) || !Array.isArray(incomingStops) || incomingStops.length === 0) {
    return false;
  }
  if (activeStops.length + incomingStops.length > MAX_ACTIVE_RIDER_DELIVERIES) return false;
  return riderCanCarryDeliveryRoute(rider, [...activeStops, ...incomingStops]);
}

export function hasCrossBusinessDispatchConsent(rider, businessIds, isBusinessOptedIn) {
  if (!Array.isArray(businessIds) || businessIds.length === 0
    || businessIds.some(id => typeof id !== 'string' || !id.trim())) return false;
  const distinctBusinessIds = [...new Set(businessIds)];
  if (distinctBusinessIds.length <= 1) return true;
  return rider?.acceptsCrossBusinessBatches === true
    && typeof isBusinessOptedIn === 'function'
    && distinctBusinessIds.every(businessId => isBusinessOptedIn(businessId) === true);
}

export function riderCanReceiveOfferFromBusiness(rider, activeStops, businessId, isBusinessOptedIn) {
  if (!Array.isArray(activeStops)) return false;
  return hasCrossBusinessDispatchConsent(
    rider,
    [...activeStops.map(stop => stop.ownerAdminId), businessId],
    isBusinessOptedIn
  );
}

export function hasPendingOfferCapacity(pendingOfferCount) {
  return Number.isInteger(pendingOfferCount)
    && pendingOfferCount >= 0
    && pendingOfferCount < MAX_PENDING_RIDER_OFFERS;
}

export function isRiderOfferUnexpired(offer, riderId, now = Date.now()) {
  const expiry = offer?.expiresAtByRider
    && Object.hasOwn(offer.expiresAtByRider, riderId)
    ? offer.expiresAtByRider[riderId]
    : offer?.expiresAt;
  if (expiry === null) return true;
  const expiresAt = new Date(expiry).getTime();
  return Number.isFinite(expiresAt) && expiresAt > now;
}
