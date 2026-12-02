const COMPLETED_RIDE_STATUSES = new Set(['DELIVERED', 'COMPLETED']);

function localDateKey(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function countCompletedTripsToday(stops, now = new Date()) {
  const today = localDateKey(now);
  if (!today || !Array.isArray(stops)) return 0;
  return stops.filter(stop =>
    COMPLETED_RIDE_STATUSES.has(String(stop.dispatchStatus || stop.status || '').toUpperCase())
    && localDateKey(stop.deliveredAt) === today
  ).length;
}

export function getGeolocationFailure(error) {
  const code = Number(error?.code);
  if (code === 1) {
    return {
      retryable: false,
      status: 'Location access blocked',
      message: 'Allow location access for Safari in your iPhone settings, make sure Location Services is on, then try again.'
    };
  }
  if (code === 3) {
    return {
      retryable: true,
      status: 'Waiting for GPS',
      message: 'GPS is taking longer than usual. Keep this page open while your phone looks for a location fix.'
    };
  }
  return {
    retryable: true,
    status: 'Waiting for GPS',
    message: 'Your phone could not get a GPS fix. Check that Location Services is on and move somewhere with a clearer signal. The app will keep trying.'
  };
}
