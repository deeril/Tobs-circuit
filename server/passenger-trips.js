export const PASSENGER_TRIP_STATUSES = Object.freeze([
  'REQUESTED',
  'SEARCHING',
  'DRIVER_ASSIGNED',
  'DRIVER_ACCEPTED',
  'DRIVER_EN_ROUTE',
  'DRIVER_ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'FAILED'
]);

const TERMINAL_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'NO_SHOW', 'FAILED']);

const ALLOWED_TRANSITIONS = new Map([
  ['REQUESTED', new Set(['SEARCHING', 'CANCELLED'])],
  ['SEARCHING', new Set(['DRIVER_ASSIGNED', 'CANCELLED', 'FAILED'])],
  ['DRIVER_ASSIGNED', new Set(['DRIVER_ACCEPTED', 'SEARCHING', 'CANCELLED'])],
  ['DRIVER_ACCEPTED', new Set(['DRIVER_EN_ROUTE', 'CANCELLED'])],
  ['DRIVER_EN_ROUTE', new Set(['DRIVER_ARRIVED', 'CANCELLED'])],
  ['DRIVER_ARRIVED', new Set(['IN_PROGRESS', 'CANCELLED', 'NO_SHOW'])],
  ['IN_PROGRESS', new Set(['COMPLETED', 'FAILED'])],
  ['COMPLETED', new Set()],
  ['CANCELLED', new Set()],
  ['NO_SHOW', new Set()],
  ['FAILED', new Set()]
]);

export function assertPassengerTripTransition(currentStatus, nextStatus) {
  if (!ALLOWED_TRANSITIONS.has(currentStatus) || !ALLOWED_TRANSITIONS.has(nextStatus)) {
    throw new TypeError('Passenger trip status is invalid.');
  }
  if (TERMINAL_STATUSES.has(currentStatus)
    || !ALLOWED_TRANSITIONS.get(currentStatus).has(nextStatus)) {
    throw new Error(`Passenger trip cannot move from ${currentStatus} to ${nextStatus}.`);
  }
}
