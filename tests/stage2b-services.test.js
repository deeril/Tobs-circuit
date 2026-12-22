import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cellsWithinRadius,
  distanceToRouteKm,
  isWithinSearchCells,
  RIDER_DISCOVERY_RADIUS_ROUNDS_KM
} from '../src/dispatch-geo.js';
import {
  getRoadRoute,
  getRoadRouteMatrix,
  resolvePhotonBaseUrl,
  searchGeoapify,
  searchPhoton
} from '../server/dispatch-services.js';
import { getAddressSuggestionDetails } from '../src/address-suggestions.js';
import { hasActiveRiderAssignment } from '../server/dispatch-assignments.js';
import { optimizeDeliveryBatch } from '../server/dispatch-optimizer.js';
import { DELETE_EXPIRED_GPS_BATCH_SQL, DISPATCH_GPS_RETENTION_DAYS } from '../server/dispatch-retention.js';

test('fallback assignment protection blocks active jobs and releases terminal history', () => {
  assert.equal(hasActiveRiderAssignment([
    { riderId: 'rider-1', status: 'ACTIVE' }
  ], [], 'rider-1'), true);
  assert.equal(hasActiveRiderAssignment([
    { riderId: 'rider-1', status: 'COMPLETED' }
  ], [], 'rider-1'), false);
  assert.equal(hasActiveRiderAssignment([], [{
    assignedDriverId: 'rider-1',
    status: 'IN_PROGRESS',
    dispatchStatus: 'HEADING_TO_PICKUP'
  }], 'rider-1'), true);
  assert.equal(hasActiveRiderAssignment([], [{
    assignedDriverId: 'rider-1',
    status: 'DELIVERED',
    dispatchStatus: 'DELIVERED'
  }], 'rider-1'), false);
  assert.equal(hasActiveRiderAssignment([], [], 'rider-1'), false);
});

test('H3 search coverage includes central and nearby cells at each supported radius', () => {
  for (const radius of [3, 5, 7, 10]) {
    const cells = cellsWithinRadius(6.5244, 3.3792, radius);
    assert.ok(cells.size > 1);
    assert.equal(isWithinSearchCells(cells, 6.5244, 3.3792), true);
    assert.throws(() => cellsWithinRadius(6.5244, 3.3792, 4), TypeError);
  }
});

test('rider discovery searches the full seven-kilometre radius', () => {
  assert.deepEqual(RIDER_DISCOVERY_RADIUS_ROUNDS_KM, [7]);
});

test('delivery optimizer groups at most three nearby orders and honors road-route deadlines', async () => {
  const anchor = {
    deliveryId: 'anchor',
    businessId: 'business-a',
    pickup: { lat: 6.5, lng: 3.3 },
    destination: { lat: 6.51, lng: 3.31 },
    packageCount: 1,
    packageWeightKg: 1,
    packageSize: 'SMALL',
    deadlineAt: new Date(Date.now() + 60 * 60_000).toISOString()
  };
  const candidates = ['near-1', 'near-2', 'near-3'].map((deliveryId, index) => ({
    ...anchor,
    deliveryId,
    pickup: { lat: 6.5 + index * 0.001, lng: 3.3 },
    destination: { lat: 6.51 + index * 0.001, lng: 3.31 },
    deadlineAt: new Date(Date.now() + 60 * 60_000).toISOString()
  }));
  const routeProvider = async () => ({ mode: 'road', distanceKm: 1, durationMinutes: 1 });
  const result = await optimizeDeliveryBatch({
    anchor,
    candidates,
    rider: {
      maxPackageCount: 3,
      maxPackageWeightKg: 5,
      maxPackageSize: 'MEDIUM',
      acceptsCrossBusinessBatches: false,
      location: { lat: 6.499, lng: 3.299 }
    },
    routeProvider
  });
  assert.equal(result.deliveries.length, 3);
  assert.equal(result.sequence.length, 3);
  assert.equal(result.route.legs.length, 6);
});

test('delivery optimizer does not reject a nearby pickup because the destination differs', async () => {
  const anchor = {
    deliveryId: 'anchor',
    businessId: 'business-a',
    pickup: { lat: 6.5, lng: 3.3 },
    destination: { lat: 6.51, lng: 3.31 },
    packageCount: 1,
    packageWeightKg: 1,
    packageSize: 'SMALL',
    deadlineAt: new Date(Date.now() + 60 * 60_000).toISOString()
  };
  const candidate = {
    ...anchor,
    deliveryId: 'different-destination',
    pickup: { lat: 6.501, lng: 3.301 },
    destination: { lat: -20, lng: 120 }
  };
  const result = await optimizeDeliveryBatch({
    anchor,
    candidates: [candidate],
    rider: {
      maxPackageCount: 3,
      maxPackageWeightKg: 5,
      maxPackageSize: 'MEDIUM',
      location: { lat: 6.499, lng: 3.299 }
    },
    routeProvider: async () => ({ mode: 'road', distanceKm: 1, durationMinutes: 1 })
  });
  assert.equal(result.deliveries.length, 2);
});

test('delivery optimizer fails closed for unknown capacity, deadline, cross-business consent, or non-road routing', async () => {
  const anchor = {
    deliveryId: 'anchor',
    businessId: 'business-a',
    pickup: { lat: 6.5, lng: 3.3 },
    destination: { lat: 6.51, lng: 3.31 },
    packageCount: 1,
    packageWeightKg: 1,
    packageSize: 'SMALL',
    deadlineAt: new Date(Date.now() + 60 * 60_000).toISOString()
  };
  const candidate = {
    ...anchor,
    deliveryId: 'candidate',
    pickup: { lat: 6.501, lng: 3.3 },
    destination: { lat: 6.511, lng: 3.31 }
  };
  const rider = {
    maxPackageCount: 3,
    maxPackageWeightKg: 5,
    maxPackageSize: 'MEDIUM',
    location: { lat: 6.499, lng: 3.299 }
  };
  const routeProvider = async () => ({ mode: 'road', distanceKm: 1, durationMinutes: 1 });
  const optimize = (overrides = {}) => optimizeDeliveryBatch({
    anchor,
    candidates: [candidate],
    rider,
    routeProvider,
    ...overrides
  });

  assert.equal((await optimize({ rider: { ...rider, maxPackageWeightKg: null } })).deliveries.length, 1);
  assert.equal((await optimize({ candidates: [{ ...candidate, deadlineAt: null }] })).deliveries.length, 1);
  assert.equal((await optimize({
    candidates: [{ ...candidate, businessId: 'business-b', businessAllowsCrossBusinessBatch: false }],
    rider: { ...rider, acceptsCrossBusinessBatches: true }
  })).deliveries.length, 1);
  assert.equal((await optimize({ routeProvider: async () => ({ mode: 'straight-line', distanceKm: 1, durationMinutes: 1 }) })).deliveries.length, 1);
});

test('route deviation detection distinguishes on-route locations from meaningful drift', () => {
  const route = {
    type: 'LineString',
    coordinates: [[3.3, 6.5], [3.4, 6.6]]
  };
  assert.ok(distanceToRouteKm({ lat: 6.55, lng: 3.35 }, route) < 0.01);
  assert.ok(distanceToRouteKm({ lat: 6.55, lng: 3.36 }, route) > 0.5);
  assert.equal(distanceToRouteKm({ lat: 6.55, lng: 3.35 }, { type: 'Point' }), Infinity);
});

test('GPS retention deletes only history older than the 14-day policy', () => {
  assert.equal(DISPATCH_GPS_RETENTION_DAYS, 14);
  assert.match(DELETE_EXPIRED_GPS_BATCH_SQL, /NOW\(\) - \(\$1::integer \* INTERVAL '1 day'\)/);
  assert.doesNotMatch(DELETE_EXPIRED_GPS_BATCH_SQL, /30 days/);
});

function encodePolyline6(points) {
  const encodeValue = value => {
    let remaining = value < 0 ? ~(value << 1) : value << 1;
    let encoded = '';
    while (remaining >= 0x20) {
      encoded += String.fromCharCode((0x20 | (remaining & 0x1f)) + 63);
      remaining >>= 5;
    }
    return encoded + String.fromCharCode(remaining + 63);
  };
  let previousLat = 0;
  let previousLng = 0;
  return points.map(([lng, lat]) => {
    const scaledLat = Math.round(lat * 1e6);
    const scaledLng = Math.round(lng * 1e6);
    const encoded = encodeValue(scaledLat - previousLat) + encodeValue(scaledLng - previousLng);
    previousLat = scaledLat;
    previousLng = scaledLng;
    return encoded;
  }).join('');
}

test('Valhalla route requests use auto costing and decode the route geometry', async t => {
  const originalFetch = globalThis.fetch;
  const shape = encodePolyline6([[3.3, 6.5], [3.4, 6.6]]);
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://router.example.test/route');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), {
      locations: [
        { lat: 6.5, lon: 3.3 },
        { lat: 6.6, lon: 3.4 }
      ],
      costing: 'auto',
      units: 'kilometers'
    });
    return new Response(JSON.stringify({
      trip: {
        summary: { length: 15.24, time: 780 },
        legs: [{ shape }]
      }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await getRoadRoute({
    baseUrl: 'https://router.example.test',
    from: { lat: 6.5, lng: 3.3 },
    to: { lat: 6.6, lng: 3.4 }
  });
  assert.equal(result.mode, 'road');
  assert.equal(result.provider, 'Valhalla');
  assert.equal(result.distanceKm, 15.24);
  assert.equal(result.durationMinutes, 13);
  assert.deepEqual(result.geometry.coordinates, [[3.3, 6.5], [3.4, 6.6]]);
});

test('Geoapify road routing keeps its key server-side and returns road geometry', async t => {
  const originalFetch = globalThis.fetch;
  const expectedGeometry = {
    type: 'LineString',
    coordinates: [[3.3, 6.5], [3.31, 6.51], [3.4, 6.6]]
  };
  globalThis.fetch = async (url, options) => {
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.origin, 'https://api.geoapify.com');
    assert.equal(parsedUrl.pathname, '/v1/routing');
    assert.equal(parsedUrl.searchParams.get('waypoints'), '6.5,3.3|6.6,3.4');
    assert.equal(parsedUrl.searchParams.get('mode'), 'drive');
    assert.equal(parsedUrl.searchParams.get('apiKey'), 'server-only-key');
    assert.equal(options.headers.Accept, 'application/json');
    return new Response(JSON.stringify({
      features: [{
        geometry: expectedGeometry,
        properties: { distance: 15240, time: 780 }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await getRoadRoute({
    apiKey: 'server-only-key',
    from: { lat: 6.5, lng: 3.3 },
    to: { lat: 6.6, lng: 3.4 }
  });
  assert.equal(result.mode, 'road');
  assert.equal(result.provider, 'Geoapify');
  assert.equal(result.distanceKm, 15.24);
  assert.equal(result.durationMinutes, 13);
  assert.deepEqual(result.geometry, expectedGeometry);
});

test('Valhalla road matrix returns actual road costs for every source and destination', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://router.example.test/sources_to_targets');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), {
      sources: [
        { lat: 6.5, lon: 3.3 },
        { lat: 6.51, lon: 3.31 }
      ],
      targets: [
        { lat: 6.51, lon: 3.31 },
        { lat: 6.52, lon: 3.32 }
      ],
      costing: 'auto',
      units: 'kilometers'
    });
    return new Response(JSON.stringify({
      sources_to_targets: [[
        { distance: 4.2, time: 600 },
        { distance: 8.6, time: 900 }
      ], [
        { distance: 2.1, time: 300 },
        { distance: 6.3, time: 720 }
      ]]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await getRoadRouteMatrix({
    baseUrl: 'https://router.example.test',
    sources: [
      { lat: 6.5, lng: 3.3 },
      { lat: 6.51, lng: 3.31 }
    ],
    destinations: [
      { lat: 6.51, lng: 3.31 },
      { lat: 6.52, lng: 3.32 }
    ]
  });
  assert.deepEqual(result, [
    [
      { mode: 'road', distanceKm: 4.2, durationMinutes: 10 },
      { mode: 'road', distanceKm: 8.6, durationMinutes: 15 }
    ],
    [
      { mode: 'road', distanceKm: 2.1, durationMinutes: 5 },
      { mode: 'road', distanceKm: 6.3, durationMinutes: 12 }
    ]
  ]);
});

test('routing reports an explicit straight-line fallback when unconfigured or unavailable', async t => {
  const originalFetch = globalThis.fetch;
  const unconfigured = await getRoadRoute({
    from: { lat: 6.5, lng: 3.3 },
    to: { lat: 6.6, lng: 3.4 }
  });
  assert.equal(unconfigured.mode, 'straight-line');
  assert.match(unconfigured.warning, /not configured/i);

  globalThis.fetch = async () => { throw new Error('offline'); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const unavailable = await getRoadRoute({
    baseUrl: 'https://router.example.test',
    from: { lat: 6.5, lng: 3.3 },
    to: { lat: 6.6, lng: 3.4 }
  });
  assert.equal(unavailable.mode, 'straight-line');
  assert.match(unavailable.warning, /temporarily unavailable/i);
});

test('Photon searches validate input, bound results, and preserve provider properties', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.pathname, '/api');
    assert.equal(parsedUrl.searchParams.get('limit'), '10');
    return new Response(JSON.stringify({
      features: Array.from({ length: 7 }, (_, index) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [3.3 + index / 100, 6.5] },
        properties: { name: `Lagos ${index}` }
      }))
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const results = await searchPhoton({
    baseUrl: 'https://photon.example.test/',
    query: 'Ikeja',
    lat: 6.5,
    lng: 3.3
  });
  assert.equal(results.length, 5);
  assert.equal(results[0].properties.name, 'Lagos 0');
  await assert.rejects(() => searchPhoton({ baseUrl: '', query: 'Ikeja' }), /not configured/i);
  await assert.rejects(() => searchPhoton({ baseUrl: 'https://photon.example.test', query: 'x' }), TypeError);
});

test('Photon results prefer precise street addresses while preserving provider order', async t => {
  const originalFetch = globalThis.fetch;
  const features = [
    { geometry: { type: 'Point', coordinates: [3.3, 6.5] }, properties: { name: 'Lekki Phase 2' } },
    { geometry: { type: 'Point', coordinates: [3.31, 6.51] }, properties: { housenumber: '8', street: 'Ero Close' } },
    { geometry: { type: 'Point', coordinates: [3.32, 6.52] }, properties: { housenumber: '4A', street: 'Ero Close' } }
  ];
  globalThis.fetch = async () => new Response(JSON.stringify({ features }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
  t.after(() => { globalThis.fetch = originalFetch; });

  const results = await searchPhoton({
    baseUrl: 'https://photon.example.test',
    query: '4a Ero Close Igbo Efon Lekki Phase 2 Lagos',
    lat: 6.5,
    lng: 3.3
  });
  assert.deepEqual(results.map(feature => feature.properties.housenumber), ['4A', '8']);
  assert.deepEqual(getAddressSuggestionDetails({
    properties: {
      housenumber: '4a',
      street: 'Ero Close',
      suburb: 'Igbo Efon',
      district: 'Lekki Phase 2',
      city: 'Lagos',
      country: 'Nigeria'
    }
  }), {
    primary: '4a Ero Close',
    secondary: 'Igbo Efon, Lekki Phase 2, Lagos, Nigeria'
  });
});

test('Geoapify autocomplete keeps its key server-side and biases results to the search location', async t => {
  const originalFetch = globalThis.fetch;
  const feature = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [3.3, 6.5] },
    properties: { street: 'Ero Close', housenumber: '4A', city: 'Lagos' }
  };
  globalThis.fetch = async (url, options) => {
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.origin, 'https://api.geoapify.com');
    assert.equal(parsedUrl.pathname, '/v1/geocode/autocomplete');
    assert.equal(parsedUrl.searchParams.get('text'), '4A Ero Close');
    assert.equal(parsedUrl.searchParams.get('bias'), 'proximity:3.3,6.5');
    assert.equal(parsedUrl.searchParams.get('apiKey'), 'server-only-key');
    assert.equal(options.headers.Accept, 'application/json');
    return new Response(JSON.stringify({ features: [feature] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const results = await searchGeoapify({
    apiKey: 'server-only-key',
    query: '4A Ero Close',
    lat: 6.5,
    lng: 3.3
  });
  assert.deepEqual(results, [feature]);
  assert.equal(getAddressSuggestionDetails(results[0]).primary, '4A Ero Close');
});

test('Geoapify reverse lookup validates inputs and returns only valid point features', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.pathname, '/v1/geocode/reverse');
    assert.equal(parsedUrl.searchParams.get('lat'), '6.5');
    assert.equal(parsedUrl.searchParams.get('lon'), '3.3');
    assert.equal(parsedUrl.searchParams.get('limit'), '1');
    return new Response(JSON.stringify({
      features: [
        { geometry: { type: 'Point', coordinates: [3.3, 6.5] }, properties: { city: 'Lagos' } },
        { geometry: { type: 'Point', coordinates: [181, 6.5] }, properties: { city: 'Invalid' } }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const results = await searchGeoapify({
    apiKey: 'server-only-key',
    lat: 6.5,
    lng: 3.3,
    reverse: true
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].properties.city, 'Lagos');
  await assert.rejects(() => searchGeoapify({ apiKey: '', query: 'Lagos' }), /not configured/i);
  await assert.rejects(() => searchGeoapify({ apiKey: 'server-only-key', query: 'x' }), TypeError);
});

test('Photon reverse geocoding allows a slow provider response', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, { signal, headers }) => {
    assert.equal(headers['User-Agent'], 'TobsCircuit/1.0 (+https://tobs-circuit.vercel.app)');
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(resolve, 5500);
      signal.addEventListener('abort', () => {
        clearTimeout(timeout);
        reject(signal.reason);
      }, { once: true });
    });
    return new Response(JSON.stringify({
      features: [{
        geometry: { type: 'Point', coordinates: [3.3, 6.5] },
        properties: { name: 'Lagos' }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const results = await searchPhoton({
    baseUrl: 'https://photon.example.test',
    lat: 6.5,
    lng: 3.3,
    reverse: true
  });
  assert.equal(results[0].properties.name, 'Lagos');
});

test('Photon configuration defaults to the live provider and accepts an override', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(new URL(url).origin, 'https://photon.komoot.io');
    return new Response(JSON.stringify({
      features: [{
        geometry: { type: 'Point', coordinates: [3.3792, 6.5244] },
        properties: { name: 'Lagos' }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  assert.equal(resolvePhotonBaseUrl(''), 'https://photon.komoot.io');
  assert.equal(resolvePhotonBaseUrl('  https://photon.example.test/  '), 'https://photon.example.test/');
  const results = await searchPhoton({
    baseUrl: resolvePhotonBaseUrl(''),
    query: 'Ikeja Lagos',
    lat: 6.5244,
    lng: 3.3792
  });
  assert.equal(results[0].properties.name, 'Lagos');
});
