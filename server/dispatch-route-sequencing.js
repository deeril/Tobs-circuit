function validCoordinates(point) {
  return Number.isFinite(point?.lat) && point.lat >= -90 && point.lat <= 90
    && Number.isFinite(point?.lng) && point.lng >= -180 && point.lng <= 180;
}

function samePoint(left, right) {
  return left.lat === right.lat && left.lng === right.lng;
}

function pointKey(point) {
  return `${point.lat},${point.lng}`;
}

function validateRoadLeg(route) {
  if (route?.mode !== 'road'
    || !Number.isFinite(route.distanceKm) || route.distanceKm < 0
    || !Number.isFinite(route.durationMinutes) || route.durationMinutes < 0
    || route.geometry?.type !== 'LineString'
    || !Array.isArray(route.geometry.coordinates)
    || route.geometry.coordinates.length < 2
    || route.geometry.coordinates.some(point =>
      !Array.isArray(point) || point.length < 2
        || !Number.isFinite(point[0]) || point[0] < -180 || point[0] > 180
        || !Number.isFinite(point[1]) || point[1] < -90 || point[1] > 90
    )) {
    throw new Error('A usable road route is required to sequence delivery stops.');
  }
  return route;
}

function validateRoadCost(cost) {
  if (cost?.mode !== 'road'
    || !Number.isFinite(cost.distanceKm) || cost.distanceKm < 0
    || !Number.isFinite(cost.durationMinutes) || cost.durationMinutes < 0) {
    throw new Error('The road-routing provider could not calculate every pending stop.');
  }
  return cost;
}

function isAlreadyPickedUp(stop) {
  return [
    'HEADING_TO_DESTINATION', 'ARRIVED_AT_DESTINATION'
  ].includes(String(stop.dispatchStatus || stop.status || '').toUpperCase());
}

function isCurrentCommitment(stop) {
  return [
    'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP',
    'HEADING_TO_DESTINATION', 'ARRIVED_AT_DESTINATION'
  ].includes(String(stop.dispatchStatus || stop.status || '').toUpperCase());
}

function zeroLengthRoadRoute(point) {
  return {
    mode: 'road',
    distanceKm: 0,
    durationMinutes: 0,
    geometry: {
      type: 'LineString',
      coordinates: [[point.lng, point.lat], [point.lng, point.lat]]
    }
  };
}

function joinRouteCoordinates(routes) {
  return routes.flatMap((route, routeIndex) =>
    routeIndex === 0
      ? route.geometry.coordinates
      : route.geometry.coordinates.slice(1)
  );
}

export async function sequenceStopsByRoad({
  origin,
  stops,
  routeMatrixProvider,
  routeProvider,
  now = Date.now()
}) {
  if (!validCoordinates(origin)) {
    throw new TypeError('A current rider location with valid coordinates is required.');
  }
  if (!Array.isArray(stops) || stops.length === 0) {
    throw new TypeError('At least one pending delivery stop is required.');
  }
  if (typeof routeMatrixProvider !== 'function' || typeof routeProvider !== 'function') {
    throw new TypeError('Road routing providers are required to sequence delivery stops.');
  }

  const ids = new Set();
  const normalizedStops = stops.map(stop => {
    if (!stop || typeof stop.id !== 'string' || !stop.id || ids.has(stop.id)) {
      throw new TypeError('Delivery stop identifiers must be present and unique.');
    }
    ids.add(stop.id);
    if (!validCoordinates({ lat: stop.lat, lng: stop.lng })) {
      throw new TypeError(`Delivery stop ${stop.id} is missing valid destination coordinates.`);
    }
    const pickup = stop.pickupLat == null && stop.pickupLng == null
      ? { lat: stop.lat, lng: stop.lng }
      : { lat: stop.pickupLat, lng: stop.pickupLng };
    if (!validCoordinates(pickup)) {
      throw new TypeError(`Delivery stop ${stop.id} is missing valid pickup coordinates.`);
    }
    return { stop, pickup, destination: { lat: stop.lat, lng: stop.lng } };
  });

  const locationsByKey = new Map();
  for (const { pickup, destination } of normalizedStops) {
    locationsByKey.set(pointKey(pickup), pickup);
    locationsByKey.set(pointKey(destination), destination);
  }
  const destinations = [...locationsByKey.values()];
  const sourcesByKey = new Map([[pointKey(origin), origin]]);
  for (const destination of destinations) sourcesByKey.set(pointKey(destination), destination);
  const sources = [...sourcesByKey.values()];
  const matrix = await routeMatrixProvider(sources, destinations);
  if (!Array.isArray(matrix) || matrix.length !== sources.length
    || matrix.some(row => !Array.isArray(row) || row.length !== destinations.length)) {
    throw new Error('The road-routing provider returned an incomplete distance matrix.');
  }

  const sourceIndexByKey = new Map(sources.map((source, index) => [pointKey(source), index]));
  const destinationIndexByKey = new Map(destinations.map((destination, index) => [
    pointKey(destination),
    index
  ]));
  const costBetween = (from, to) => samePoint(from, to)
    ? { distanceKm: 0, durationMinutes: 0 }
    : validateRoadCost(matrix[
      sourceIndexByKey.get(pointKey(from))
    ]?.[destinationIndexByKey.get(pointKey(to))]);
  const remaining = [...normalizedStops];
  const sequence = [];
  let current = origin;
  let elapsedMinutes = 0;
  while (remaining.length) {
    const ranked = remaining.map(entry => {
      const { stop, pickup, destination } = entry;
      const pickedUp = isAlreadyPickedUp(stop);
      const firstPoint = pickedUp ? destination : pickup;
      const firstCost = costBetween(current, firstPoint);
      const deliveryCost = pickedUp ? firstCost : costBetween(pickup, destination);
      const elapsedToDelivery = elapsedMinutes
        + firstCost.durationMinutes
        + (pickedUp ? 0 : deliveryCost.durationMinutes);
      const deadline = new Date(stop.deliveryDeadlineAt || stop.deadlineAt || '').getTime();
      const hasDeadline = Number.isFinite(deadline);
      const lateness = hasDeadline
        ? Math.max(0, now + elapsedToDelivery * 60_000 - deadline)
        : 0;
      const slack = hasDeadline
        ? deadline - (now + elapsedToDelivery * 60_000)
        : Infinity;
      const distanceKm = pickedUp
        ? firstCost.distanceKm
        : firstCost.distanceKm + deliveryCost.distanceKm;
      const durationMinutes = firstCost.durationMinutes
        + (pickedUp ? 0 : deliveryCost.durationMinutes);
      return {
        ...entry,
        pickedUp,
        firstPoint,
        distanceKm,
        durationMinutes,
        elapsedToDelivery,
        lateness,
        slack,
        commitmentPriority: isCurrentCommitment(stop) ? 0 : 1
      };
    }).sort((left, right) =>
      left.commitmentPriority - right.commitmentPriority
      || (left.commitmentPriority === 0 && right.commitmentPriority === 0
        ? (Number(left.stop.routeSequence) || Infinity)
          - (Number(right.stop.routeSequence) || Infinity)
        : 0)
      || left.lateness - right.lateness
      || left.slack - right.slack
      || left.durationMinutes - right.durationMinutes
      || left.distanceKm - right.distanceKm
      || left.stop.id.localeCompare(right.stop.id)
    );

    const next = ranked[0];
    sequence.push(next);
    remaining.splice(remaining.findIndex(entry => entry.stop.id === next.stop.id), 1);
    current = next.destination;
    elapsedMinutes += next.durationMinutes;
  }

  const ordered = [];
  const routeStarts = new Map();
  let routeOrigin = origin;
  for (const entry of sequence) {
    routeStarts.set(entry.stop.id, routeOrigin);
    routeOrigin = entry.destination;
  }
  for (let index = 0; index < sequence.length; index += 3) {
    const batch = sequence.slice(index, index + 3);
    const routesByStop = await Promise.all(batch.map(async entry => {
      const previous = routeStarts.get(entry.stop.id);
      const legs = [];
      if (!entry.pickedUp) {
        const pickupRoute = samePoint(previous, entry.pickup)
          ? zeroLengthRoadRoute(previous)
          : validateRoadLeg(await routeProvider(previous, entry.pickup));
        legs.push(pickupRoute);
      }
      const destinationOrigin = entry.pickedUp ? previous : entry.pickup;
      const deliveryRoute = samePoint(destinationOrigin, entry.destination)
        ? zeroLengthRoadRoute(destinationOrigin)
        : validateRoadLeg(await routeProvider(destinationOrigin, entry.destination));
      legs.push(deliveryRoute);
      return {
        stop: entry.stop,
        leg: {
          mode: 'road',
          distanceKm: Number(legs.reduce((total, leg) => total + leg.distanceKm, 0).toFixed(2)),
          durationMinutes: Math.ceil(legs.reduce((total, leg) => total + leg.durationMinutes, 0)),
          geometry: { type: 'LineString', coordinates: joinRouteCoordinates(legs) }
        }
      };
    }));
    ordered.push(...routesByStop);
  }

  const totalDistanceKm = ordered.reduce((total, entry) => total + entry.leg.distanceKm, 0);
  const totalDurationMinutes = ordered.reduce((total, entry) => total + entry.leg.durationMinutes, 0);
  return {
    ordered,
    totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
    totalDurationMinutes
  };
}
