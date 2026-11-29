const COMPLETED_STATUSES = new Set(['DELIVERED', 'COMPLETED']);

export function getHistoricalRiderLinkError(stop, rider, adminId, hasActiveAssignment = false) {
  if (!stop || stop.ownerAdminId !== adminId) {
    return { status: 404, error: 'Delivery not found.' };
  }
  const isCompleted = [stop.dispatchStatus, stop.status].some(status =>
    COMPLETED_STATUSES.has(String(status || '').toUpperCase())
  );
  if (!isCompleted) {
    return { status: 409, error: 'Only completed deliveries can be linked to a historical rider.' };
  }
  if (hasActiveAssignment) {
    return { status: 409, error: 'This delivery still has an active rider assignment.' };
  }
  if (!rider || rider.role !== 'DRIVER' || rider.ownerAdminId !== adminId) {
    return { status: 400, error: 'Select a rider from your business.' };
  }

  return null;
}
