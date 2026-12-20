export function googleMapsDirectionsUrl({ origin, destination, waypoints = [] }) {
  const target = String(destination || '').trim();
  if (!target) throw new TypeError('A destination is required for Google Maps navigation.');

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('destination', target);
  url.searchParams.set('travelmode', 'driving');
  if (String(origin || '').trim()) url.searchParams.set('origin', String(origin).trim());
  const routeWaypoints = waypoints.map(point => String(point || '').trim()).filter(Boolean);
  if (routeWaypoints.length > 0) url.searchParams.set('waypoints', routeWaypoints.join('|'));
  return url.toString();
}
