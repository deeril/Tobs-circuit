const COMPLETED_RIDE_STATUSES = new Set(['DELIVERED', 'COMPLETED']);
const TERMINAL_RIDE_STATUSES = new Set([
  'DELIVERED',
  'COMPLETED',
  'FAILED',
  'UNDELIVERED',
  'DELIVERY_FAILED',
  'CANCELLED'
]);

export function getNextActiveRide(stops, completedRideId) {
  if (!Array.isArray(stops)) return null;

  return stops
    .filter(stop => {
      if (completedRideId !== undefined
        && completedRideId !== null
        && String(stop?.id) === String(completedRideId)) return false;
      return !TERMINAL_RIDE_STATUSES.has(
        String(stop?.dispatchStatus || stop?.status || '').toUpperCase()
      );
    })
    .sort((left, right) => {
      const leftSequence = Number(left.routeSequence ?? left.routeOrder);
      const rightSequence = Number(right.routeSequence ?? right.routeOrder);
      return (Number.isFinite(leftSequence) ? leftSequence : Number.MAX_SAFE_INTEGER)
        - (Number.isFinite(rightSequence) ? rightSequence : Number.MAX_SAFE_INTEGER);
    })[0] || null;
}

export function getRecordedRiderEarnings(stop) {
  const rawAmount = stop?.riderEarningsNgn;
  if (rawAmount === null || rawAmount === undefined) return null;
  if (typeof rawAmount !== 'number' && typeof rawAmount !== 'string') return null;
  if (typeof rawAmount === 'string' && !rawAmount.trim()) return null;
  const amount = Number(rawAmount);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function getRiderEarningsSummary(stops, now = new Date()) {
  const referenceDate = new Date(now);
  if (!Number.isFinite(referenceDate.getTime())) {
    return {
      completedTrips: [],
      totalRecordedNgn: 0,
      todayRecordedNgn: 0,
      weekRecordedNgn: 0,
      tripsWithRecordedEarnings: 0,
      tripsMissingEarnings: 0,
      weekly: []
    };
  }

  const completedTrips = (Array.isArray(stops) ? stops : [])
    .filter(stop => {
      const deliveredAt = new Date(stop.deliveredAt);
      return COMPLETED_RIDE_STATUSES.has(String(stop.dispatchStatus || stop.status || '').toUpperCase())
        && Number.isFinite(deliveredAt.getTime());
    })
    .sort((left, right) => new Date(right.deliveredAt) - new Date(left.deliveredAt));

  const todayKey = localDateKey(referenceDate);
  const weekStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekly = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + index);
    return {
      key: localDateKey(date),
      label: date.toLocaleDateString(undefined, { weekday: 'short' }),
      recordedNgn: 0,
      trips: 0
    };
  });
  const weeklyByDate = new Map(weekly.map(day => [day.key, day]));

  let totalRecordedNgn = 0;
  let todayRecordedNgn = 0;
  let tripsWithRecordedEarnings = 0;

  completedTrips.forEach(stop => {
    const amount = getRecordedRiderEarnings(stop);
    if (amount === null) return;

    totalRecordedNgn += amount;
    tripsWithRecordedEarnings += 1;
    const deliveredDate = localDateKey(stop.deliveredAt);
    if (deliveredDate === todayKey) todayRecordedNgn += amount;

    const day = weeklyByDate.get(deliveredDate);
    if (day) {
      day.recordedNgn += amount;
      day.trips += 1;
    }
  });

  return {
    completedTrips,
    totalRecordedNgn,
    todayRecordedNgn,
    weekRecordedNgn: weekly.reduce((total, day) => total + day.recordedNgn, 0),
    tripsWithRecordedEarnings,
    tripsMissingEarnings: completedTrips.length - tripsWithRecordedEarnings,
    weekly
  };
}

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
      message: 'GPS is taking longer than usual. Move somewhere with a clearer signal.'
    };
  }

  return {
    retryable: true,
    status: 'Waiting for GPS',
    message: 'Your phone could not get a GPS fix or network-based location. Check that Location Services is on and move somewhere with a clearer signal.'
  };
}

export function shouldResumeRiderLocation({
  role,
  riderId,
  isPreviewSession,
  isGpsActive,
  hasOptedIn,
  attemptedRiderId
}) {
  return role === 'DRIVER'
    && Boolean(riderId)
    && !isPreviewSession
    && !isGpsActive
    && hasOptedIn
    && attemptedRiderId !== riderId;
}
