import { prioritizeStreetAddressFeatures } from '../src/address-suggestions.js';

const EARTH_RADIUS_KM = 6371;
const PHOTON_REQUEST_TIMEOUT_MS = 15_000;
const GEOAPIFY_REQUEST_TIMEOUT_MS = 15_000;
const PHOTON_USER_AGENT = 'TobsCircuit/1.0 (+https://tobs-circuit.vercel.app)';
const VALID_ROUTE_PROFILES = new Map([
  ['driving', 'auto'],
  ['auto', 'auto'],
  ['car', 'auto'],
  ['cycling', 'bicycle'],
  ['bicycle', 'bicycle'],
  ['walking', 'pedestrian'],
  ['pedestrian', 'pedestrian'],
  ['motorcycle', 'motorcycle']
]);
const DEFAULT_PHOTON_BASE_URL = 'https://photon.komoot.io';

export function resolvePhotonBaseUrl(configuredBaseUrl) {
  return String(configuredBaseUrl || '').trim() || DEFAULT_PHOTON_BASE_URL;
}

export function validCoordinates(lat, lng) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90
    && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function haversineDistanceKm(from, to) {
  const radians = value => value * (Math.PI / 180);
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const arc = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat))
    * Math.sin(longitudeDelta / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function pointsAsLine(from, to) {
  return { type: 'LineString', coordinates: [[from.lng, from.lat], [to.lng, to.lat]] };
}

function photonUrl(baseUrl, resource, parameters) {
  const root = new URL(baseUrl);
  root.pathname = `${root.pathname.replace(/\/+$/, '')}/${resource}`;
  root.search = '';
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined && value !== null && value !== '') root.searchParams.set(key, String(value));
  }
  return root;
}

function decodePolyline(encoded, precision = 6) {
  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let byte = 0;
    let shift = 0;
    let result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    const deltaLat = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lat += deltaLat;
    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    const deltaLng = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lng += deltaLng;
    const scale = 10 ** precision;
    coordinates.push([lng / scale, lat / scale]);
  }
  return coordinates;
}

async function fetchJson(url, { signal, timeoutMs = 5000, method = 'GET', headers = {}, body } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Service request timed out.')), timeoutMs);
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      method,
      headers: {
        Accept: 'application/json',
        ...headers
      },
      body
    });
    if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}.`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

function validGeocodeFeatures(result) {
  if (!Array.isArray(result.features)) throw new Error('Address provider returned an invalid response.');
  return result.features.filter(feature =>
    feature?.geometry?.type === 'Point'
    && Array.isArray(feature.geometry.coordinates)
    && validCoordinates(feature.geometry.coordinates[1], feature.geometry.coordinates[0])
    && feature.properties && typeof feature.properties === 'object'
  );
}

export async function searchPhoton({ baseUrl, query, lat, lng, reverse = false, signal }) {
  if (!baseUrl) throw new Error('Address search is not configured on this server.');
  if (reverse ? !validCoordinates(lat, lng) : typeof query !== 'string' || query.trim().length < 2) {
    throw new TypeError('The address search request is invalid.');
  }
  const url = photonUrl(baseUrl, reverse ? 'reverse' : 'api', reverse
    ? { lat, lon: lng, limit: 1 }
    : { q: query.trim().slice(0, 160), lat, lon: lng, limit: 10 });
  const result = await fetchJson(url, {
    signal,
    timeoutMs: PHOTON_REQUEST_TIMEOUT_MS,
    headers: { 'User-Agent': PHOTON_USER_AGENT }
  });
  const features = validGeocodeFeatures(result);
  return reverse ? features.slice(0, 1) : prioritizeStreetAddressFeatures(features, query);
}

export async function searchGeoapify({ apiKey, query, lat, lng, reverse = false, signal }) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('Geoapify address search is not configured on this server.');
  if (reverse ? !validCoordinates(lat, lng) : typeof query !== 'string' || query.trim().length < 2) {
    throw new TypeError('The address search request is invalid.');
  }

  const url = new URL(`https://api.geoapify.com/v1/geocode/${reverse ? 'reverse' : 'autocomplete'}`);
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('limit', reverse ? '1' : '10');
  url.searchParams.set('apiKey', key);
  if (reverse) {
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
  } else {
    url.searchParams.set('text', query.trim().slice(0, 160));
    if (validCoordinates(lat, lng)) {
      url.searchParams.set('bias', `proximity:${lng},${lat}`);
    }
  }

  const result = await fetchJson(url, {
    signal,
    timeoutMs: GEOAPIFY_REQUEST_TIMEOUT_MS
  });
  const features = validGeocodeFeatures(result);
  return reverse ? features.slice(0, 1) : prioritizeStreetAddressFeatures(features, query);
}

function normalizeRouteProfile(profile) {
  const candidate = String(profile || 'auto').trim().toLowerCase();
  return VALID_ROUTE_PROFILES.get(candidate) || 'auto';
}

function buildValhallaRequest(baseUrl, from, to, profile) {
  const root = new URL(baseUrl);
  root.pathname = `${root.pathname.replace(/\/+$/, '')}/route`;
  root.search = '';
  const requestBody = {
    locations: [
      { lat: from.lat, lon: from.lng },
      { lat: to.lat, lon: to.lng }
    ],
    costing: normalizeRouteProfile(profile),
    units: 'kilometers'
  };
  return { root, requestBody };
}

function geoapifyRoutingMode(profile) {
  switch (normalizeRouteProfile(profile)) {
    case 'motorcycle':
      return 'motorcycle';
    case 'bicycle':
      return 'bicycle';
    case 'pedestrian':
      return 'walk';
    default:
      return 'drive';
  }
}

async function getGeoapifyRoadRoute({ apiKey, profile, from, to, signal }) {
  const url = new URL('https://api.geoapify.com/v1/routing');
  url.searchParams.set('waypoints', `${from.lat},${from.lng}|${to.lat},${to.lng}`);
  url.searchParams.set('mode', geoapifyRoutingMode(profile));
  url.searchParams.set('apiKey', apiKey);
  const result = await fetchJson(url, { signal, timeoutMs: 15_000 });
  const feature = result?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  const distanceMeters = Number(feature?.properties?.distance);
  const durationSeconds = Number(feature?.properties?.time);
  if (feature?.geometry?.type !== 'LineString'
    || !Array.isArray(coordinates) || coordinates.length < 2
    || coordinates.some(point =>
      !Array.isArray(point) || !validCoordinates(point[1], point[0]))
    || !Number.isFinite(distanceMeters) || distanceMeters < 0
    || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new Error('Geoapify returned no usable road route.');
  }
  return {
    provider: 'Geoapify',
    mode: 'road',
    warning: null,
    distanceKm: Number((distanceMeters / 1000).toFixed(2)),
    durationMinutes: Math.max(1, Math.ceil(durationSeconds / 60)),
    geometry: { type: 'LineString', coordinates }
  };
}

function buildValhallaMatrixRequest(baseUrl, sources, destinations, profile) {
  const root = new URL(baseUrl);
  root.pathname = `${root.pathname.replace(/\/+$/, '')}/sources_to_targets`;
  root.search = '';
  return {
    root,
    requestBody: {
      sources: sources.map(point => ({ lat: point.lat, lon: point.lng })),
      targets: destinations.map(point => ({ lat: point.lat, lon: point.lng })),
      costing: normalizeRouteProfile(profile),
      units: 'kilometers'
    }
  };
}

export async function getRoadRouteMatrix({
  baseUrl,
  profile = 'auto',
  from,
  sources = from ? [from] : null,
  destinations,
  signal
}) {
  if (!Array.isArray(sources) || sources.length === 0
    || sources.some(point => !validCoordinates(point?.lat, point?.lng))
    || !Array.isArray(destinations)
    || destinations.some(point => !validCoordinates(point?.lat, point?.lng))) {
    throw new TypeError('The route matrix coordinates are invalid.');
  }
  if (!baseUrl) throw new Error('Road routing is not configured on this server.');
  if (destinations.length === 0) return [];

  const { root, requestBody } = buildValhallaMatrixRequest(baseUrl, sources, destinations, profile);
  const result = await fetchJson(root, {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
    timeoutMs: 15_000
  });
  const rows = result?.sources_to_targets;
  if (!Array.isArray(rows) || rows.length !== sources.length
    || rows.some(row => !Array.isArray(row) || row.length !== destinations.length)) {
    throw new Error('The road-routing provider returned an invalid distance matrix.');
  }
  return rows.map(row => row.map(cell => {
    const distanceKm = Number(cell?.distance);
    const durationSeconds = Number(cell?.time);
    if (!Number.isFinite(distanceKm) || distanceKm < 0
      || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
      return { mode: 'unavailable', distanceKm: null, durationMinutes: null };
    }
    return {
      mode: 'road',
      distanceKm,
      durationMinutes: durationSeconds / 60
    };
  }));
}

export async function getRoadRoute({
  apiKey,
  baseUrl,
  profile = 'auto',
  from,
  to,
  signal
}) {
  if (!validCoordinates(from?.lat, from?.lng) || !validCoordinates(to?.lat, to?.lng)) {
    throw new TypeError('The route coordinates are invalid.');
  }
  const straightLineKm = haversineDistanceKm(from, to);
  const fallback = reason => ({
    provider: null,
    mode: 'straight-line',
    warning: reason,
    distanceKm: Number(straightLineKm.toFixed(2)),
    durationMinutes: Math.max(1, Math.ceil(straightLineKm / 20 * 60)),
    geometry: pointsAsLine(from, to)
  });
  const geoapifyKey = String(apiKey || '').trim();
  const failedProviders = [];
  if (geoapifyKey) {
    try {
      return await getGeoapifyRoadRoute({ apiKey: geoapifyKey, profile, from, to, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      failedProviders.push('Geoapify');
    }
  }
  if (baseUrl) {
    try {
      const { root, requestBody } = buildValhallaRequest(baseUrl, from, to, profile);
      const result = await fetchJson(root, {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      });
      const trip = result?.trip;
      const leg = trip?.legs?.[0];
      const shape = leg?.shape || trip?.shape || '';
      const coordinates = shape ? decodePolyline(shape) : [[from.lng, from.lat], [to.lng, to.lat]];
      const distanceKm = Number(trip?.summary?.length ?? leg?.summary?.length);
      const durationSeconds = Number(trip?.summary?.time ?? leg?.summary?.time);
      if (!trip || !Number.isFinite(distanceKm) || !Number.isFinite(durationSeconds)
        || !Array.isArray(coordinates) || coordinates.length < 2
        || coordinates.some(([lng, lat]) => !validCoordinates(lat, lng))) {
        throw new Error('Valhalla returned no usable road route.');
      }
      return {
        provider: 'Valhalla',
        mode: 'road',
        warning: null,
        distanceKm: Number(distanceKm.toFixed(2)),
        durationMinutes: Math.max(1, Math.ceil(durationSeconds / 60)),
        geometry: {
          type: 'LineString',
          coordinates: coordinates.map(([lng, lat]) => [lng, lat])
        }
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      failedProviders.push('Valhalla');
    }
  }
  if (!geoapifyKey && !baseUrl) {
    return fallback('Road routing is not configured; showing a straight-line estimate.');
  }
  return fallback(`${failedProviders.join(' and ')} routing is temporarily unavailable; showing a straight-line estimate.`);
}
