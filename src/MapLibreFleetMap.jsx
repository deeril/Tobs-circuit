import React, { useEffect, useRef, useState } from 'react';
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker as MapLibreMarker,
  NavigationControl,
  setWorkerUrl
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { distanceToRouteKm } from './dispatch-geo.js';
import {
  getCurrentLocationZoom,
  getLocalMapZoom,
  getRiderMarkerInitial,
  getRiderMarkerState,
  getRouteStopMarkerInfo,
  isValidMapLocation,
  reconcileMapMarkers,
  toMapLibrePoint
} from './maplibre-markers.js';
import { googleMapsDirectionsUrl } from './map-navigation.js';

setWorkerUrl(maplibreWorkerUrl);

const LOCATION_FRESHNESS_MS = 90_000;
const ROUTE_REFRESH_MS = 30_000;
const DEVIATION_REROUTE_COOLDOWN_MS = 15_000;
const ROUTE_DEVIATION_THRESHOLD_KM = 0.5;
const MAX_ROUTES = 8;
const NIGERIA_MAP_BOUNDS = [
  [2.4, 3.7],
  [15.1, 14.4]
];
const ACTIVE_DELIVERY_STATUSES = [
  'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP',
  'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION'
];

function getStopRouteOrder(stop) {
  if (Number.isInteger(stop.routeSequence) && stop.routeSequence > 0) return stop.routeSequence;
  return Number.isInteger(stop.routeOrder) && stop.routeOrder > 0 ? stop.routeOrder : null;
}

function straightLineGeometry(from, to) {
  return { type: 'LineString', coordinates: [[from.lng, from.lat], [to.lng, to.lat]] };
}

function getMobileMapPadding(map, bottomFallback) {
  const container = map.getContainer();
  const mapBounds = container.getBoundingClientRect();
  const mapPanel = container.closest('.admin-map-panel');
  const appShell = container.closest('.app-shell');
  const mobileUi = document.querySelector('.mobile-dispatch-ui');
  const visibleBounds = element => {
    if (!element) return null;
    const bounds = element.getBoundingClientRect();
    return bounds.width > 0 && bounds.height > 0 ? bounds : null;
  };
  const topbarBounds = visibleBounds(mobileUi?.querySelector('.mobile-dispatch-topbar'))
    || visibleBounds(mapPanel?.querySelector('.admin-map-toolbar'));
  const sheetBounds = visibleBounds(mobileUi?.querySelector('.mobile-dispatch-sheet'));
  const sidebarBounds = visibleBounds(appShell?.querySelector('.admin-dashboard-sidebar'));
  const top = topbarBounds
    ? Math.ceil(topbarBounds.bottom - mapBounds.top + 12)
    : 76;
  const bottom = sheetBounds
    ? Math.ceil(mapBounds.bottom - sheetBounds.top + 16)
    : sidebarBounds
      ? Math.ceil(mapBounds.bottom - sidebarBounds.top + 16)
      : bottomFallback;
  return { top, right: 32, bottom, left: 32 };
}

function makeMarkerElement(className, label, text, icon) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.setAttribute('aria-label', label);
  element.title = label;
  const content = document.createElement('span');
  content.className = 'maplibre-marker-content';
  if (icon) {
    const iconElement = document.createElement('span');
    iconElement.className = 'maplibre-marker-icon';
    iconElement.setAttribute('aria-hidden', 'true');
    iconElement.textContent = icon;
    content.append(iconElement);
  }
  const labelElement = document.createElement('span');
  labelElement.className = 'maplibre-marker-label';
  labelElement.textContent = text;
  content.append(labelElement);
  element.append(content);
  return element;
}

export default function MapLibreFleetMap({
  styleUrl,
  apiBaseUrl = '',
  center,
  currentLocation = null,
  followDriverLocation = false,
  mobileBottomSheetVisible = false,
  drivers,
  stops = [],
  now,
  selectedDriverId,
  selectedStopId,
  onReadyChange,
  onDriverSelect,
  onStopSelect
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const initialCenterRef = useRef(center);
  const manualMapViewRef = useRef(false);
  const mapHasLoadedRef = useRef(false);
  const markerRefs = useRef(new Map());
  const routeProgressRef = useRef(new Map());
  const routeInputsRef = useRef({ drivers, now, stops, selectedDriverId, currentLocation });
  const lastCandidateFitKeyRef = useRef('');
  const lastActiveRideFitKeyRef = useRef('');
  const requestCallbacksRef = useRef({ onReadyChange, onDriverSelect, onStopSelect });
  const [mapLoaded, setMapLoaded] = useState(false);
  const [usingRoadRoutes, setUsingRoadRoutes] = useState(true);
  const [routeSummaries, setRouteSummaries] = useState([]);
  const [mapError, setMapError] = useState('');
  const [followPreference, setFollowPreference] = useState(false);
  const followEnabled = followPreference;

  useEffect(() => {
    requestCallbacksRef.current = { onReadyChange, onDriverSelect, onStopSelect };
  }, [onReadyChange, onDriverSelect, onStopSelect]);

  useEffect(() => {
    routeInputsRef.current = { drivers, now, stops, selectedDriverId, currentLocation };
  }, [currentLocation, drivers, now, selectedDriverId, stops]);

  useEffect(() => {
    const container = containerRef.current;
    const markers = markerRefs.current;
    if (!styleUrl || !container) return undefined;
    let active = true;
    const map = new MapLibreMap({
      container,
      style: styleUrl,
      center: [initialCenterRef.current.lng, initialCenterRef.current.lat],
      maxBounds: NIGERIA_MAP_BOUNDS,
      zoom: getLocalMapZoom({
        latitude: initialCenterRef.current.lat,
        width: container.clientWidth,
        height: container.clientHeight
      }),
      cooperativeGestures: false,
      dragPan: true,
      touchZoomRotate: true,
      attributionControl: true
    });
    map.addControl(new NavigationControl({ visualizePitch: false }), 'top-right');
    mapRef.current = map;
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(container);
    map.once('load', () => {
      if (!active) return;
      map.addSource('delivery-routes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });
      map.addLayer({
        id: 'delivery-route-lines',
        type: 'line',
        source: 'delivery-routes',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['coalesce', ['get', 'width'], 4],
          'line-opacity': ['coalesce', ['get', 'opacity'], 0.78]
        }
      });
      map.on('click', 'delivery-route-lines', event => {
        const properties = event.features?.[0]?.properties;
        if (typeof properties?.navigationDestination !== 'string'
          || !properties.navigationDestination.trim()) return;
        try {
          window.open(
            googleMapsDirectionsUrl({
              origin: properties.navigationOrigin,
              destination: properties.navigationDestination
            }),
            '_blank',
            'noopener,noreferrer'
          );
        } catch (error) {
          console.error('Could not open the selected road route in Google Maps:', error);
        }
      });
      map.on('mouseenter', 'delivery-route-lines', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'delivery-route-lines', () => {
        map.getCanvas().style.cursor = '';
      });
      const handleUserMapGesture = event => {
        if (!event.originalEvent) return;
        manualMapViewRef.current = true;
        setFollowPreference(false);
      };
      map.on('dragstart', handleUserMapGesture);
      map.on('zoomstart', handleUserMapGesture);
      map.on('rotatestart', handleUserMapGesture);
      map.on('pitchstart', handleUserMapGesture);
      setMapLoaded(true);
      mapHasLoadedRef.current = true;
      requestCallbacksRef.current.onReadyChange?.(true);
    });
    map.on('error', event => {
      if (!active || mapHasLoadedRef.current) return;
      console.error('MapLibre map could not be initialized:', event.error);
      setMapError('The interactive map could not load. Check the map style URL and network access.');
      requestCallbacksRef.current.onReadyChange?.(false);
    });
    return () => {
      active = false;
      resizeObserver.disconnect();
      for (const marker of markers.values()) marker.remove();
      markers.clear();
      map.remove();
      mapRef.current = null;
      mapHasLoadedRef.current = false;
    };
  }, [styleUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return undefined;
    const updateMobilePadding = () => {
      const container = map.getContainer();
      const mobileUi = document.querySelector('.mobile-dispatch-ui');
      const mobileUiBounds = mobileUi?.getBoundingClientRect();
      const hasVisibleMobileUi = Boolean(mobileUiBounds?.width && mobileUiBounds?.height);
      if (container.clientWidth < 768 && (mobileBottomSheetVisible || hasVisibleMobileUi)) {
        map.setPadding(getMobileMapPadding(
          map,
          mobileBottomSheetVisible
            ? Math.ceil(Math.min(window.innerHeight * 0.62, 580) + 16)
            : 0
        ));
        return;
      }
      map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    };
    updateMobilePadding();
    map.on('resize', updateMobilePadding);
    window.addEventListener('resize', updateMobilePadding);
    const overlayObserver = new ResizeObserver(updateMobilePadding);
    const mobileUi = document.querySelector('.mobile-dispatch-ui');
    const mobileTopbar = mobileUi?.querySelector('.mobile-dispatch-topbar');
    const mobileSheet = mobileUi?.querySelector('.mobile-dispatch-sheet');
    if (mobileUi) overlayObserver.observe(mobileUi);
    if (mobileTopbar) overlayObserver.observe(mobileTopbar);
    if (mobileSheet) overlayObserver.observe(mobileSheet);
    return () => {
      overlayObserver.disconnect();
      map.off('resize', updateMobilePadding);
      window.removeEventListener('resize', updateMobilePadding);
    };
  }, [mapLoaded, mobileBottomSheetVisible]);

  const centerLat = center.lat;
  const centerLng = center.lng;
  const selectedStop = stops.find(stop => stop.id === selectedStopId);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !isValidMapLocation(centerLat, centerLng)) return;
    if (!followDriverLocation || !followEnabled || selectedStopId || manualMapViewRef.current) return;
    const rider = drivers.find(driver => driver.id === selectedDriverId)
      || drivers.find(driver => isValidMapLocation(driver.lat, driver.lng));
    const point = isValidMapLocation(currentLocation?.lat, currentLocation?.lng)
      ? [currentLocation.lng, currentLocation.lat]
      : rider && isValidMapLocation(rider.lat, rider.lng)
        ? [rider.lng, rider.lat]
        : null;
    if (point) {
      map.easeTo({
        center: point,
        zoom: getCurrentLocationZoom(map.getZoom()),
        duration: 750
      });
    } else if (!selectedDriverId) {
      map.setCenter([centerLng, centerLat]);
    }
  }, [
    centerLat, centerLng, currentLocation, drivers, followDriverLocation,
    followEnabled, mapLoaded, selectedDriverId, selectedStopId
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const activeStops = stops.filter(stop =>
      stop.assignedDriverId
      && ACTIVE_DELIVERY_STATUSES.includes(String(stop.dispatchStatus || '').toUpperCase())
    );
    const selectedDriverForStop = selectedStop?.assignedDriverId;
    const focusDriverId = selectedDriverId || selectedDriverForStop;
    const routeStops = activeStops.filter(stop =>
      !focusDriverId || stop.assignedDriverId === focusDriverId
    );
    if (selectedStop && !routeStops.some(stop => stop.id === selectedStop.id)) {
      routeStops.push(selectedStop);
    }
    if (manualMapViewRef.current && !selectedStopId && !selectedDriverId) return;
    const selectedRider = drivers.find(driver => driver.id === focusDriverId)
      || (routeStops[0] && drivers.find(driver => driver.id === routeStops[0].assignedDriverId));
    const hasCurrentLocation = isValidMapLocation(currentLocation?.lat, currentLocation?.lng);
    const focusCoordinates = [
      ...(hasCurrentLocation ? [[currentLocation.lng, currentLocation.lat]] : []),
      ...(selectedRider && isValidMapLocation(selectedRider.lat, selectedRider.lng)
        ? [[selectedRider.lng, selectedRider.lat]]
        : []),
      ...routeStops.flatMap(stop => [
        ...(isValidMapLocation(stop.pickupLat, stop.pickupLng) ? [[stop.pickupLng, stop.pickupLat]] : []),
        ...(isValidMapLocation(stop.lat, stop.lng) ? [[stop.lng, stop.lat]] : [])
      ])
    ];
    if (focusCoordinates.length > 0) {
      const fitKey = [
        focusDriverId || '',
        selectedStopId || '',
        hasCurrentLocation ? 'current-location' : 'no-current-location',
        ...routeStops.map(stop => [
          stop.id,
          stop.dispatchStatus || stop.status,
          stop.routeOrder ?? stop.routeSequence ?? '',
          stop.pickupLng ?? '',
          stop.pickupLat ?? '',
          stop.lng ?? '',
          stop.lat ?? ''
        ].join(':'))
      ].join('|');

      if (focusCoordinates.length > 0
        && fitKey !== lastActiveRideFitKeyRef.current) {
        lastActiveRideFitKeyRef.current = fitKey;
        if (focusCoordinates.length === 1) {
          map.easeTo({
            center: focusCoordinates[0],
            zoom: hasCurrentLocation ? getCurrentLocationZoom(map.getZoom()) : 13,
            duration: 450
          });
        } else {
          const bounds = focusCoordinates.reduce(
            (result, point) => result.extend(point),
            new LngLatBounds()
          );
          const isMobileMap = map.getContainer().clientWidth < 768;
          const padding = isMobileMap
            ? 24
            : 76;
          map.fitBounds(bounds, {
            padding,
            maxZoom: isMobileMap ? 13 : 14,
            duration: 450
          });
        }
      }
      return;
    }

    lastActiveRideFitKeyRef.current = '';
    if (hasCurrentLocation) {
      map.easeTo({
        center: [currentLocation.lng, currentLocation.lat],
        zoom: getCurrentLocationZoom(map.getZoom()),
        duration: 450
      });
      return;
    }
    if (selectedDriverId) return;
    const candidates = drivers.filter(driver =>
      (driver.isPreviewFixture || (driver.isAvailable && driver.isTracking))
      && isValidMapLocation(driver.lat, driver.lng)
    );
    if (!candidates.length) return;
    const fitKey = candidates.map(driver => driver.id).sort().join(':');
    if (fitKey === lastCandidateFitKeyRef.current) return;
    lastCandidateFitKeyRef.current = fitKey;
    const coordinates = candidates.flatMap(driver => {
      const delivery = stops.find(stop => stop.id === driver.deliveryId);
      return [
        [driver.lng, driver.lat],
        ...(delivery && isValidMapLocation(delivery.pickupLat, delivery.pickupLng)
          ? [[delivery.pickupLng, delivery.pickupLat]]
          : []),
        ...(delivery && isValidMapLocation(delivery.lat, delivery.lng)
          ? [[delivery.lng, delivery.lat]]
          : [])
      ];
    });
    if (coordinates.length === 1) {
      map.setCenter(coordinates[0]);
      return;
    }
    const bounds = coordinates.reduce((result, point) => result.extend(point), new LngLatBounds());
    map.fitBounds(bounds, { padding: 72, maxZoom: 12, duration: 450 });
  }, [
    currentLocation, drivers, mapLoaded, mobileBottomSheetVisible,
    selectedDriverId, selectedStop, selectedStopId, stops
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const desiredMarkers = new Map();
    const activeRiderIds = new Set(stops
      .filter(stop => ACTIVE_DELIVERY_STATUSES.includes(stop.dispatchStatus))
      .map(stop => stop.assignedDriverId)
      .filter(Boolean));
    const routeMarkerInfo = getRouteStopMarkerInfo(stops);
    for (const driver of drivers) {
      const markerState = getRiderMarkerState(driver, activeRiderIds, now);
      if (!markerState) continue;
      const isFresh = markerState.kind === 'live';
      const isPreview = markerState.kind === 'preview';
      const initial = getRiderMarkerInitial(driver.name);
      desiredMarkers.set(`rider:${driver.id}`, {
        point: toMapLibrePoint(driver.lat, driver.lng),
        title: `Rider ${initial}${driver.locationUpdatedAt ? ` · updated ${new Date(driver.locationUpdatedAt).toLocaleString()}` : ''}`,
        className: [
          isPreview
            ? 'maplibre-rider-preview-marker'
            : isFresh ? 'maplibre-rider-marker' : 'maplibre-rider-stale-marker',
          driver.id === selectedDriverId ? 'maplibre-rider-marker-selected' : ''
        ].filter(Boolean).join(' '),
        text: initial,
        icon: null,
        rotation: Number.isFinite(driver.heading) ? driver.heading : 0,
        onClick: () => requestCallbacksRef.current.onDriverSelect?.(driver.id)
      });
    }
    const plannedStops = stops.filter(stop => getStopRouteOrder(stop) !== null);
    const routeStart = plannedStops
      .filter(stop => isValidMapLocation(stop.routeStartLocation?.lat, stop.routeStartLocation?.lng))
      .sort((left, right) => getStopRouteOrder(left) - getStopRouteOrder(right))[0]?.routeStartLocation;
    if (routeStart) {
      desiredMarkers.set('route-start', {
        point: toMapLibrePoint(routeStart.lat, routeStart.lng),
        title: 'Route starting location · rider GPS when the sequence was calculated',
        className: 'maplibre-route-start-marker',
        text: 'Start',
        icon: 'S'
      });
    }
    for (const stop of stops) {
      if (isValidMapLocation(stop.pickupLat, stop.pickupLng)) {
        desiredMarkers.set(`pickup:${stop.id}`, {
          point: toMapLibrePoint(stop.pickupLat, stop.pickupLng),
          title: `Pickup location · ${stop.pickupAddress || 'Address unavailable'}`,
          className: 'maplibre-pickup-marker',
          text: 'Pickup location',
          icon: '📍'
        });
      }
      if (isValidMapLocation(stop.lat, stop.lng)) {
        const markerInfo = routeMarkerInfo.get(stop.id);
        const isCompleted = markerInfo?.isCompleted
          ?? ['DELIVERED', 'COMPLETED'].some(status =>
            [stop.dispatchStatus, stop.status].some(value => String(value || '').toUpperCase() === status)
          );
        const stopOrder = markerInfo?.number ?? getStopRouteOrder(stop);
        const isNextStop = markerInfo?.isNext === true;
        const sequenceText = stopOrder !== null
          ? `Dropoff ${stopOrder}`
          : 'Dropoff';
        desiredMarkers.set(`destination:${stop.id}`, {
          point: toMapLibrePoint(stop.lat, stop.lng),
          title: `${sequenceText} · ${stop.address || 'Address unavailable'} · ${stop.dispatchStatus || stop.status || 'Pending'}`,
          className: [
            'maplibre-destination-marker',
            stopOrder !== null ? 'maplibre-route-stop-marker' : '',
            isNextStop ? 'maplibre-route-stop-marker-next' : '',
            isCompleted ? 'maplibre-destination-marker-completed' : '',
            stop.id === selectedStopId ? 'maplibre-destination-marker-selected' : ''
          ].filter(Boolean).join(' '),
          text: stopOrder !== null ? isCompleted ? '✓' : String(stopOrder) : sequenceText,
          icon: stopOrder === null && isCompleted ? '✓' : null,
          anchor: 'center',
          onClick: () => requestCallbacksRef.current.onStopSelect?.(stop.id)
        });
      }
    }
    if (isValidMapLocation(currentLocation?.lat, currentLocation?.lng)) {
      desiredMarkers.set('current-location', {
        point: toMapLibrePoint(currentLocation.lat, currentLocation.lng),
        title: 'Your current location',
        className: 'maplibre-current-location-marker',
        text: '',
        icon: null
      });
    }
    reconcileMapMarkers(markerRefs.current, desiredMarkers, details => {
        const element = makeMarkerElement(details.className, details.title, details.text, details.icon);
          const iconElement = element.querySelector('.maplibre-marker-icon');
          if (iconElement && Number.isFinite(details.rotation)) {
            iconElement.style.transform = `rotate(${details.rotation}deg)`;
          }
          element.addEventListener('click', details.onClick || (() => {}));
        const marker = new MapLibreMarker({ element, anchor: details.anchor || 'bottom' })
          .setLngLat(details.point)
          .addTo(map);
        return marker;
      });
  }, [currentLocation, drivers, mapLoaded, now, selectedDriverId, selectedStopId, stops]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !map.getSource('delivery-routes')) return undefined;
    const controller = new AbortController();
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      const {
        drivers: currentDrivers,
        now: currentNow,
        stops: currentStops,
      } = routeInputsRef.current;
      const liveDrivers = new Map(currentDrivers.filter(driver =>
        driver.isTracking
        && driver.locationUpdatedAt
        && currentNow - new Date(driver.locationUpdatedAt).getTime() < LOCATION_FRESHNESS_MS
        && isValidMapLocation(driver.lat, driver.lng)
      ).map(driver => [driver.id, driver]));
      const sequencedStops = currentStops.filter(stop =>
        Number.isInteger(stop.routeSequence) && stop.routeSequence > 0
      );
      const legacyRoutes = currentStops.filter(stop =>
        !Number.isInteger(stop.routeSequence)
        && isValidMapLocation(stop.pickupLat, stop.pickupLng)
        && isValidMapLocation(stop.lat, stop.lng)
        && ACTIVE_DELIVERY_STATUSES.includes(stop.dispatchStatus)
      ).slice(0, MAX_ROUTES);
      const features = [];
      const summaries = [];
      let allRoadRoutes = true;
      try {
        for (const stop of sequencedStops) {
          if (stop.routeLegGeometry?.type !== 'LineString'
            || !Array.isArray(stop.routeLegGeometry.coordinates)
            || stop.routeLegGeometry.coordinates.length < 2) continue;
          const completed = ['DELIVERED', 'COMPLETED'].includes(
            String(stop.dispatchStatus || stop.status || '').toUpperCase()
          );
          features.push({
            type: 'Feature',
            properties: {
              color: completed ? '#16a34a' : '#2563eb',
              width: completed ? 4 : 3.5,
              opacity: completed ? 0.9 : 0.68,
              navigationOrigin: stop.pickupAddress
                || (isValidMapLocation(stop.pickupLat, stop.pickupLng)
                  ? `${stop.pickupLat},${stop.pickupLng}`
                  : ''),
              navigationDestination: stop.address
                || (isValidMapLocation(stop.lat, stop.lng) ? `${stop.lat},${stop.lng}` : '')
            },
            geometry: stop.routeLegGeometry
          });
        }

        const sequencedByDriver = new Map();
        for (const stop of sequencedStops) {
          if (!stop.assignedDriverId || ['DELIVERED', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(
            String(stop.dispatchStatus || stop.status || '').toUpperCase()
          )) continue;
          const group = sequencedByDriver.get(stop.assignedDriverId) || [];
          group.push(stop);
          sequencedByDriver.set(stop.assignedDriverId, group);
        }
        for (const [driverId, routeStops] of sequencedByDriver) {
          const driver = liveDrivers.get(driverId);
          if (!driver) continue;
          routeStops.sort((left, right) =>
            (left.routeOrder ?? left.routeSequence) - (right.routeOrder ?? right.routeSequence)
          );
          const stop = routeStops[0];
          const headingToPickup = ['RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP']
            .includes(stop.dispatchStatus);
          const from = { lat: driver.lat, lng: driver.lng };
          const to = headingToPickup
            && isValidMapLocation(stop.pickupLat, stop.pickupLng)
            ? { lat: stop.pickupLat, lng: stop.pickupLng }
            : { lat: stop.lat, lng: stop.lng };
          if (from.lat === to.lat && from.lng === to.lng) continue;
          const progressKey = `live:${driverId}`;
          const progress = routeProgressRef.current.get(progressKey);
          const sameLeg = progress
            && progress.destination.lat === to.lat
            && progress.destination.lng === to.lng
            && progress.status === stop.dispatchStatus;
          const deviated = Boolean(sameLeg
            && distanceToRouteKm(from, progress.geometry) > ROUTE_DEVIATION_THRESHOLD_KM);
          const routeAge = progress ? Date.now() - progress.requestedAt : Infinity;
          const shouldRerouteForDeviation = deviated
            && routeAge >= DEVIATION_REROUTE_COOLDOWN_MS;
          let route = sameLeg ? progress.route : null;
          if (!route || routeAge >= ROUTE_REFRESH_MS || shouldRerouteForDeviation) {
            const query = new URLSearchParams({
              fromLat: String(from.lat),
              fromLng: String(from.lng),
              toLat: String(to.lat),
              toLng: String(to.lng)
            });
            try {
              const response = await fetch(`${apiBaseUrl}/api/routing/route?${query}`, {
                credentials: apiBaseUrl ? 'include' : 'same-origin',
                signal: controller.signal
              });
              if (!response.ok) throw new Error(`Route request failed (${response.status}).`);
              route = { ...(await response.json()), requestedAt: Date.now() };
            } catch (error) {
              if (controller.signal.aborted) return;
              console.error('Could not load a road route for the next rider stop:', error);
              route = {
                mode: 'straight-line',
                geometry: straightLineGeometry(from, to),
                requestedAt: Date.now()
              };
            }
          }
          if (controller.signal.aborted) return;
          routeProgressRef.current.set(progressKey, {
            geometry: route.geometry,
            destination: to,
            status: stop.dispatchStatus,
            route,
            requestedAt: route.requestedAt
          });
          allRoadRoutes = allRoadRoutes && route.mode === 'road';
          features.push({
            type: 'Feature',
            properties: {
              color: '#f59e0b',
              width: 5,
              opacity: 0.92,
              navigationOrigin: `${from.lat},${from.lng}`,
              navigationDestination: headingToPickup
                ? stop.pickupAddress || `${to.lat},${to.lng}`
                : stop.address || `${to.lat},${to.lng}`
            },
            geometry: route.geometry
          });
          summaries.push({
            stopId: stop.id,
            driverId,
            status: stop.dispatchStatus,
            distanceKm: route.distanceKm,
            durationMinutes: route.durationMinutes,
            mode: route.mode,
            locationUpdatedAt: driver.locationUpdatedAt,
            deviated: shouldRerouteForDeviation
          });
        }

        for (const stop of legacyRoutes) {
          const driver = liveDrivers.get(stop.assignedDriverId);
          if (!driver) continue;
          const headingToPickup = ['RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP']
            .includes(stop.dispatchStatus);
          const from = { lat: driver.lat, lng: driver.lng };
          const to = headingToPickup
            ? { lat: stop.pickupLat, lng: stop.pickupLng }
            : { lat: stop.lat, lng: stop.lng };
          if (from.lat === to.lat && from.lng === to.lng) continue;

          const progress = routeProgressRef.current.get(stop.id);
          const sameLeg = progress
            && progress.destination.lat === to.lat
            && progress.destination.lng === to.lng
            && progress.status === stop.dispatchStatus;
          const deviated = Boolean(driver && sameLeg
            && distanceToRouteKm({ lat: driver.lat, lng: driver.lng }, progress.geometry)
              > ROUTE_DEVIATION_THRESHOLD_KM);
          const routeAge = progress ? Date.now() - progress.requestedAt : Infinity;
          const shouldRerouteForDeviation = deviated
            && routeAge >= DEVIATION_REROUTE_COOLDOWN_MS;
          let route = sameLeg ? progress.route : null;
          if (!route || routeAge >= ROUTE_REFRESH_MS || shouldRerouteForDeviation) {
            const query = new URLSearchParams({
              fromLat: String(from.lat),
              fromLng: String(from.lng),
              toLat: String(to.lat),
              toLng: String(to.lng)
            });
            try {
              const response = await fetch(`${apiBaseUrl}/api/routing/route?${query}`, {
                credentials: apiBaseUrl ? 'include' : 'same-origin',
                signal: controller.signal
              });
              if (!response.ok) throw new Error(`Route request failed (${response.status}).`);
              route = { ...(await response.json()), requestedAt: Date.now() };
            } catch (error) {
              if (controller.signal.aborted) return;
              console.error('Could not load a road route for the delivery map:', error);
              route = {
                mode: 'straight-line',
                geometry: straightLineGeometry(from, to),
                requestedAt: Date.now()
              };
            }
          }
          if (controller.signal.aborted) return;
          routeProgressRef.current.set(stop.id, {
            geometry: route.geometry,
            destination: to,
            status: stop.dispatchStatus,
            route,
            requestedAt: route.requestedAt
          });
          allRoadRoutes = allRoadRoutes && route.mode === 'road';
          features.push({
            type: 'Feature',
            properties: {
              color: headingToPickup ? '#b4d83d' : '#25271f',
              navigationOrigin: `${from.lat},${from.lng}`,
              navigationDestination: headingToPickup
                ? stop.pickupAddress || `${to.lat},${to.lng}`
                : stop.address || `${to.lat},${to.lng}`
            },
            geometry: route.geometry
          });
          summaries.push({
            stopId: stop.id,
            driverId: stop.assignedDriverId,
            status: stop.dispatchStatus,
            distanceKm: route.distanceKm,
            durationMinutes: route.durationMinutes,
            mode: route.mode,
            locationUpdatedAt: driver.locationUpdatedAt,
            deviated: shouldRerouteForDeviation
          });
        }
        if (controller.signal.aborted) return;
        map.getSource('delivery-routes')?.setData({ type: 'FeatureCollection', features });
        setUsingRoadRoutes(allRoadRoutes);
        setRouteSummaries(summaries);
      } finally {
        refreshing = false;
      }
    };

    refresh();
    const intervalId = window.setInterval(refresh, 10_000);
    return () => {
      window.clearInterval(intervalId);
      controller.abort();
    };
  }, [apiBaseUrl, mapLoaded]);

  const isFollowing = Boolean(followDriverLocation && followEnabled && !selectedStopId);

  return (
    <div className="maplibre-fleet-map absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />
      {mapError && (
        <p role="status" className="absolute inset-x-3 top-3 z-10 rounded-xl border border-amber-300 bg-amber-50/95 px-3 py-2 text-[10px] font-semibold text-amber-950 shadow">
          {mapError}
        </p>
      )}
      <div className="absolute right-3 top-3 z-10 flex flex-wrap justify-end gap-2">
        {isValidMapLocation(currentLocation?.lat, currentLocation?.lng) && (
          <button
            type="button"
            aria-label="Center map on current location"
            onClick={() => {
              const map = mapRef.current;
              if (!map) return;
              manualMapViewRef.current = false;
              if (followDriverLocation) setFollowPreference(true);
              map.easeTo({
                center: [currentLocation.lng, currentLocation.lat],
                zoom: getCurrentLocationZoom(map.getZoom()),
                duration: 450
              });
            }}
            className="rounded-lg border border-slate-300 bg-white/95 px-2.5 py-1.5 text-[10px] font-bold text-slate-800 shadow"
            title="Center and zoom on your current location"
          >
            My location
          </button>
        )}
        <button
          type="button"
          disabled={!followDriverLocation}
          aria-pressed={isFollowing}
          onClick={() => {
            const nextValue = !isFollowing;
            setFollowPreference(nextValue);
            if (nextValue) manualMapViewRef.current = false;
          }}
          className="rounded-lg border border-slate-300 bg-white/95 px-2.5 py-1.5 text-[10px] font-bold text-slate-800 shadow disabled:cursor-not-allowed disabled:opacity-70"
          title={followDriverLocation ? 'Toggle automatic rider following' : 'Follow mode is available while fresh rider GPS is being shared'}
        >
          {isFollowing ? 'Following rider' : 'Follow rider'}
        </button>
        <span
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50/95 px-2.5 py-1.5 text-[10px] font-bold text-amber-950 shadow"
          title="No verified live traffic provider is configured for this service area."
        >
          Traffic unavailable
        </span>
      </div>
      {(() => {
        const activeSequence = stops.filter(stop =>
          stop.assignedDriverId
          && Number.isInteger(stop.routeSequence)
          && !['DELIVERED', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(
            String(stop.dispatchStatus || stop.status || '').toUpperCase()
          )
        ).sort((left, right) =>
          (left.routeOrder ?? left.routeSequence) - (right.routeOrder ?? right.routeSequence)
        );
        const trackedStop = selectedStop
          || activeSequence[0]
          || stops.find(stop =>
            stop.assignedDriverId && ACTIVE_DELIVERY_STATUSES.includes(stop.dispatchStatus)
          );
        if (!trackedStop) return null;
        const summary = routeSummaries.find(route => route.stopId === trackedStop.id);
        const rider = drivers.find(driver => driver.id === trackedStop.assignedDriverId);
        const trackedStatus = String(trackedStop.dispatchStatus || trackedStop.status || '').toUpperCase();
        const headingToPickup = [
          'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP'
        ].includes(trackedStatus);
        const navigationDestination = headingToPickup
          ? trackedStop.pickupAddress
            || (isValidMapLocation(trackedStop.pickupLat, trackedStop.pickupLng)
              ? `${trackedStop.pickupLat},${trackedStop.pickupLng}`
              : '')
          : trackedStop.address
            || (isValidMapLocation(trackedStop.lat, trackedStop.lng)
              ? `${trackedStop.lat},${trackedStop.lng}`
              : '');
        const navigationOrigin = isValidMapLocation(currentLocation?.lat, currentLocation?.lng)
          ? `${currentLocation.lat},${currentLocation.lng}`
          : rider && isValidMapLocation(rider.lat, rider.lng)
            ? `${rider.lat},${rider.lng}`
            : trackedStop.pickupAddress || '';
        const locationIsFresh = Boolean(rider?.isTracking && rider.locationUpdatedAt
          && now - new Date(rider.locationUpdatedAt).getTime() < LOCATION_FRESHNESS_MS);
        return (
          <div className="absolute bottom-3 left-3 z-10 max-w-[min(22rem,calc(100%-1.5rem))] rounded-xl bg-white/95 px-3 py-2 text-[10px] font-semibold text-slate-800 shadow">
            <p className="font-extrabold">
              {selectedStop
                ? `Stop ${selectedStop.routeSequence || selectedStop.routeOrder || ''}`.trim()
                : 'Next destination'}
            </p>
            <p className="truncate">{trackedStop.address || 'Delivery address unavailable'}</p>
            <p>Status: {String(trackedStop.dispatchStatus || trackedStop.status || 'Pending').replaceAll('_', ' ')}</p>
            {summary && locationIsFresh ? (
              <p>
                ETA {summary.durationMinutes ?? '—'} min · {summary.distanceKm ?? '—'} km
                {summary.status === 'RIDER_ASSIGNED' || summary.status === 'RIDER_ACCEPTED'
                  || summary.status === 'HEADING_TO_PICKUP'
                  ? ' to pickup'
                  : ' to destination'}
                {summary.mode !== 'road' ? ' · straight-line estimate' : ''}
                {summary.deviated ? ' · route recalculated' : ''}
              </p>
            ) : (
              <p>
                {locationIsFresh ? 'Waiting for next road estimate' : `Last known location: ${rider?.locationUpdatedAt
                  ? new Date(rider.locationUpdatedAt).toLocaleString()
                  : 'unavailable'} · ETA updates when live tracking resumes.`}
              </p>
            )}
            {activeSequence.length > 0 && (
              <p className="mt-1 truncate font-bold">
                Route: Start → {activeSequence.map(stop => `Stop ${stop.routeSequence}`).join(' → ')}
              </p>
            )}
            {navigationDestination && (
              <button
                type="button"
                onClick={() => {
                  try {
                    window.open(
                      googleMapsDirectionsUrl({
                        origin: navigationOrigin,
                        destination: navigationDestination
                      }),
                      '_blank',
                      'noopener,noreferrer'
                    );
                  } catch (error) {
                    console.error('Could not open delivery navigation in Google Maps:', error);
                  }
                }}
                className="mt-2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[10px] font-bold text-white"
              >
                Open in Google Maps
              </button>
            )}
          </div>
        );
      })()}
      {mapLoaded && !usingRoadRoutes && (
        <p className="absolute bottom-3 right-3 z-10 rounded-lg bg-white/95 px-3 py-2 text-[10px] font-semibold text-slate-700 shadow">
          Showing straight-line estimates where road routes are unavailable.
        </p>
      )}
    </div>
  );
}
