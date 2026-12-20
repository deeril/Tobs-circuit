import assert from 'node:assert/strict';
import test from 'node:test';
import { googleMapsDirectionsUrl } from '../src/map-navigation.js';

test('builds a Google Maps driving route with origin and destination', () => {
  const url = new URL(googleMapsDirectionsUrl({
    origin: '6.5244,3.3792',
    destination: '12 Admiralty Way, Lagos'
  }));

  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.pathname, '/maps/dir/');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('origin'), '6.5244,3.3792');
  assert.equal(url.searchParams.get('destination'), '12 Admiralty Way, Lagos');
  assert.equal(url.searchParams.get('travelmode'), 'driving');
});

test('omits absent origin and ignores empty waypoints for browser location fallback', () => {
  const url = new URL(googleMapsDirectionsUrl({
    origin: '',
    destination: '3.3908,6.4478',
    waypoints: ['', null]
  }));

  assert.equal(url.searchParams.has('origin'), false);
  assert.equal(url.searchParams.has('waypoints'), false);
});

test('rejects a missing navigation destination', () => {
  assert.throws(() => googleMapsDirectionsUrl({ destination: ' ' }), /destination is required/i);
});
