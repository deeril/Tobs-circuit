const DELIVERED_STATUSES = new Set(['DELIVERED', 'COMPLETED']);

export function getHistoryRiderId(stop) {
  if (stop?.historicalRiderLinkedAt && stop.lastAssignedDriverId) {
    return stop.lastAssignedDriverId;
  }
  if (stop?.assignedDriverId) return stop.assignedDriverId;

  const isDelivered = [stop?.dispatchStatus, stop?.status].some(status =>
    DELIVERED_STATUSES.has(String(status || '').toUpperCase())
  );
  return isDelivered ? stop?.lastAssignedDriverId || '' : '';
}
