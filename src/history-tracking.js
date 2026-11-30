import { getHistoryRiderId } from './history-rider.js';

const TERMINAL_STATUSES = new Set([
  'DELIVERED',
  'COMPLETED',
  'FAILED',
  'UNDELIVERED',
  'DELIVERY_FAILED',
  'CANCELLED'
]);

function getStopActivityTime(stop) {
  const timestamp = new Date(
    stop.updatedAt || stop.createdAt || stop.createdOn || stop.deliveredAt || stop.failedAt || 0
  ).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function getRiderTrackingStop(stops, riderId) {
  if (!riderId) return null;

  const riderStops = stops.filter(stop => getHistoryRiderId(stop) === riderId);
  const activeStops = riderStops.filter(stop => {
    const status = String(stop.dispatchStatus || stop.status || '').toUpperCase();
    return stop.assignedDriverId === riderId && !TERMINAL_STATUSES.has(status);
  });
  const candidates = activeStops.length > 0 ? activeStops : riderStops;

  return [...candidates].sort((left, right) =>
    getStopActivityTime(right) - getStopActivityTime(left)
  )[0] || null;
}
