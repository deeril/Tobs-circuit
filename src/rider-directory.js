export function filterRiderDirectory(riders, filter, availableRiderIds) {
  if (!Array.isArray(riders)) return [];
  if (filter === 'AVAILABLE') {
    return riders.filter(rider =>
      rider.isAvailable === true && availableRiderIds.has(rider.id)
    );
  }
  if (filter === 'OUT_FOR_DELIVERY') {
    return riders.filter(rider => rider.isOutForDelivery);
  }
  return riders;
}
