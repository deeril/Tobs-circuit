import React, { Suspense, lazy, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import brandLogo from './assets/droplag-logo.png';
import bicycleDeliveryImage from './assets/droplag-cargo-bicycle.png';
import motorcycleDeliveryImage from './assets/droplag-delivery-rider.png';
import carDeliveryImage from './assets/droplag-orange-car.png';
import IntroScreen from './IntroScreen.jsx';
import { ADMIN_NAV_ITEMS } from './adminNavigation.js';
import SuperAdminDashboard from './SuperAdminDashboard.jsx';
import GoogleSignInButton from './GoogleSignInButton.jsx';
import PassengerRideBooking from './PassengerRideBooking.jsx';
const CustomerCareDashboard = lazy(() => import('./CustomerCareDashboard.jsx'));
const AdminDashboard = lazy(() => import('./AdminDashboard.jsx'));
const RiderDashboard = lazy(() => import('./RiderDashboard.jsx'));
const MobileDispatchRouteUi = lazy(() => import('./MobileDispatchRouteUi.jsx'));
import DeliveryChatPanel from './DeliveryChatPanel.jsx';
import DirectDriverChatPanel from './DirectDriverChatPanel.jsx';
import DispatchCallControls from './DispatchCallControls.jsx';
import driverTermsText from './driver-terms.md?raw';
import { applyBusinessRiderLocation } from './dispatch-map-state.js';
import { getHistoryRiderId } from './history-rider.js';
import { getRiderTrackingStop } from './history-tracking.js';
import { filterRiderDirectory } from './rider-directory.js';
import { googleMapsDirectionsUrl } from './map-navigation.js';
import { fetchWithRetry } from './api-fetch.js';
import {
  getGeolocationFailure,
  getRecordedRiderEarnings,
  shouldResumeRiderLocation
} from './rider-dashboard-utils.js';
import { createRealtimeSocket } from './realtime-socket.js';
import {
  disableBrowserNotifications,
  showBrowserNotification
} from './browser-notifications.js';
import { vibrateToggle } from './haptics.js';
import {
  getSavedNotificationSound,
  playNotificationSound,
  playRiderSearchSound,
  saveNotificationSound,
  startRiderSearchSound,
  unlockNotificationAudio
} from './notification-sounds.js';
import {
  getAddressSuggestionDetails,
  getAddressSuggestionLabel,
  prioritizeStreetAddressFeatures
} from './address-suggestions.js';
import {
  MapPin, CarFront, CheckCircle2, XCircle, Clock, Package, Search, Plus, Trash2, Home,
  ChevronRight, Check, AlertCircle, Truck, ExternalLink, Radio,
  ChevronLeft, Target, Users, Shield,
 ArrowDownUp, LogOut, User, Phone, ArrowUp, ArrowDown,
 MessageSquare, X,
 BellRing, Eye, EyeOff, Maximize2, Minimize2
} from 'lucide-react';

const startDepot = { id: 'depot_1', name: 'Ikeja Central Depot', lat: 6.6018, lng: 3.3515 };
const formatNaira = amount => new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  maximumFractionDigits: 0
}).format(amount);
const DRIVER_TERMS_VERSION = 'tobs-driver-rider-terms-2026-11-16-v1';
const DRIVER_DATA_NOTICE_VERSION = 'tobs-driver-data-notice-2026-12-20-v2';
const EMPTY_DRIVER_APPLICATION = {
  fullName: '',
  identityType: 'NIN',
  identityNumber: '',
  motherName: '',
  fatherName: '',
  phone: '',
  nextOfKinName: '',
  nextOfKinPhone: '',
  nextOfKinIdentityType: 'NIN',
  nextOfKinIdentityNumber: '',
  residentialAddress: '',
  zone: '',
  vehicleType: '',
  vehicle: '',
  driverLicenseNumber: '',
  vehicleMake: '',
  vehicleModel: '',
  vehicleYear: '',
  vehicleRegistration: '',
  driverPhoto: null,
  nextOfKinPhoto: null,
  nextOfKinConsent: false,
  dataNoticeAccepted: false,
  termsAccepted: false
};

const DRIVER_DATA_NOTICE_TEXT = 'We collect your identity and contact details, photographs, vehicle information, next-of-kin details, agreement acceptance records, bank account details, and—only when you enable it—live location. These details are used for onboarding, identity and safety checks, emergency contact, delivery matching, operations, and payouts. Private identity, family, photo, and payout details are encrypted and are not included in the business-facing driver profile. Businesses can see your limited dispatch profile and live location while you are sharing location and eligible for nearby offers within their configured pickup radius or near your active delivery route. Your profile and payout details are accessible to you and authorized platform personnel for operational and payout purposes. Location sharing can be stopped from your dashboard; doing so removes you from live nearby discovery.';

function VehicleTypeIcon({ vehicleType, className, style }) {
  const accent = style?.color || '#2866df';
  return (
    <svg
      viewBox="0 0 64 48"
      className={className}
      style={style}
      fill="none"
      aria-hidden="true"
    >
      {vehicleType === 'BICYCLE' ? (
        <>
          <circle cx="13" cy="36" r="8" stroke={accent} strokeWidth="3" />
          <circle cx="49" cy="36" r="8" stroke={accent} strokeWidth="3" />
          <path d="m13 36 11-17 12 17H13l9-13h14l13 13M24 19h-7" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="34" cy="8" r="3.5" fill={accent} />
          <path d="m32 13-7 7 9 5 6-8 7 3" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : vehicleType === 'MOTORCYCLE' ? (
        <>
          <circle cx="13" cy="36" r="8" stroke={accent} strokeWidth="3" />
          <circle cx="50" cy="36" r="8" stroke={accent} strokeWidth="3" />
          <path d="m13 36 7-12h13l12 12H25l8-11h11l6-8h5" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="38" cy="8" r="3.5" fill={accent} />
          <path d="m36 13-8 6 9 5 7-7 8 2" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d="m11 27 4-12q1-3 4-3h26q3 0 4 3l4 12v13H11V27Z" stroke={accent} strokeWidth="3" strokeLinejoin="round" />
          <path d="m16 26 3-10h26l3 10H16ZM11 31h5m32 0h5M18 40v3m28-3v3" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="19" cy="33" r="2" fill={accent} />
          <circle cx="45" cy="33" r="2" fill={accent} />
        </>
      )}
    </svg>
  );
}

const DELIVERY_TYPES = [
  { vehicleType: 'BICYCLE', label: 'Bicycle', description: 'Bicycle delivery', color: '#e47b22', Icon: VehicleTypeIcon, image: bicycleDeliveryImage },
  { vehicleType: 'MOTORCYCLE', label: 'Bike', description: 'Motorcycle delivery', color: '#2866df', Icon: VehicleTypeIcon, image: motorcycleDeliveryImage },
  { vehicleType: 'CAR', label: 'Car', description: 'Car delivery', color: '#c39a1e', Icon: VehicleTypeIcon, image: carDeliveryImage }
];
const DELIVERY_CANCELLATION_REASONS = [
  'Found a better alternative',
  'Courier asked to pay outside the app',
  'Courier is not getting closer',
  'Courier asked me to cancel',
  'Pickup is taking too long',
  'Price dispute with courier',
  'Other'
];
const MAX_DELIVERY_ADDRESSES = 5;
const MAX_ACTIVE_RIDER_DELIVERIES = 10;
const MAX_PENDING_RIDER_OFFERS = 2;
const RIDER_SEARCH_RETRY_DELAY_MS = 60_000;

const createDeliveryAddressDraft = () => ({
  id: `l_${crypto.randomUUID()}`,
  name: '',
  receiverPhone: '',
  receiverEmail: '',
  address: '',
  lat: null,
  lng: null
});
const DRIVER_REGISTRATION_VEHICLES = [
  { vehicleType: 'BICYCLE', label: 'Bicycle', color: '#e47b22' },
  { vehicleType: 'MOTORCYCLE', label: 'Motorcycle', color: '#2866df' },
  { vehicleType: 'CAR', label: 'Car', color: '#c39a1e' }
];
let csrfTokenCache = '';
let csrfTokenRequest = null;
const SESSION_USER_CACHE_KEY = 'droplag_cached_session_user';
const RIDER_LIVE_LOCATION_KEY_PREFIX = 'droplag_live_location_opt_in:';

function setRiderLiveLocationPreference(riderId, enabled) {
  if (!riderId) return;
  try {
    const key = `${RIDER_LIVE_LOCATION_KEY_PREFIX}${riderId}`;
    if (enabled) localStorage.setItem(key, 'true');
    else localStorage.removeItem(key);
  } catch (error) {
    console.warn('Could not save the rider live-location preference:', error);
  }
}

function showLiveLocationLoginNotification(role) {
  const body = role === 'ADMIN'
    ? 'Open dispatch to view riders sharing live location.'
    : 'Open DropLag to manage live location sharing.';
  const notification = new window.Notification('DropLag live location', {
    body,
    icon: brandLogo,
    tag: `droplag-live-location-${role}-${Date.now()}`
  });
  notification.onclick = () => window.focus();
}

function readCachedJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeCachedJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
}

function cacheSessionUser(user) {
  writeCachedJson(SESSION_USER_CACHE_KEY, user ? {
    id: user.id,
    role: user.role,
    name: user.name,
    orgName: user.orgName,
    status: user.status,
    driverProfileComplete: user.driverProfileComplete
  } : null);
}

function readCachedSessionUser() {
  const user = readCachedJson(SESSION_USER_CACHE_KEY, null);
  return user && typeof user.id === 'string'
    && ['ADMIN', 'DRIVER', 'PASSENGER', 'CUSTOMER_CARE'].includes(user.role)
    ? user
    : null;
}

function isAppVisible() {
  return document.visibilityState !== 'hidden';
}

function readImageAsDataUrl(file, label) {
  if (typeof Blob === 'undefined' || !(file instanceof Blob)) {
    return Promise.reject(new Error(`Please choose the ${label} again.`));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`The ${label} could not be read. Please choose it again.`));
    try {
      reader.readAsDataURL(file);
    } catch {
      reject(new Error(`The ${label} could not be read. Please choose it again.`));
    }
  });
}
const PREVIEW_ADDRESS_SUGGESTIONS = [
  {
    properties: {
      name: '15a Ero Close Igbo Efon Lekki Phase 2',
      housenumber: '15a',
      street: 'Ero Close',
      suburb: 'Igbo Efon',
      district: 'Lekki Phase 2',
      local_government_area: 'Eti-Osa',
      city: 'Lagos',
      country: 'Nigeria'
    },
    geometry: { coordinates: [3.3903, 6.4474] }
  },
  {
    properties: {
      name: '4a Ero Close Igbo Efon Lekki Phase 2',
      housenumber: '4a',
      street: 'Ero Close',
      suburb: 'Igbo Efon',
      district: 'Lekki Phase 2',
      local_government_area: 'Eti-Osa',
      city: 'Lagos',
      country: 'Nigeria'
    },
    geometry: { coordinates: [3.3908, 6.4478] }
  },
  {
    properties: {
      name: '12 Admiralty Way Lekki Phase 1',
      housenumber: '12',
      street: 'Admiralty Way',
      suburb: 'Lekki Phase 1',
      local_government_area: 'Eti-Osa',
      city: 'Lagos',
      country: 'Nigeria'
    },
    geometry: { coordinates: [3.4741, 6.4472] }
  }
];

function AddressAutocomplete({ value, onChange, onSelect, placeholder, inputClassName, inputStyle, id, proximity }) {
  const proximityLat = Number.isFinite(proximity?.lat) ? proximity.lat : null;
  const proximityLng = Number.isFinite(proximity?.lng) ? proximity.lng : null;
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionProvider, setSuggestionProvider] = useState('photon');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2 || !isOpen) return undefined;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setIsLoading(true);
      setError('');
      const localPreviewMode = import.meta.env.DEV
        && new URLSearchParams(window.location.search).has('preview');
      if (IS_GITHUB_PAGES_DEMO || localPreviewMode) {
        const normalizedQuery = query.toLowerCase();
        const sampleSuggestions = PREVIEW_ADDRESS_SUGGESTIONS.filter(feature =>
          `${feature.properties.name}, ${feature.properties.city}`.toLowerCase().includes(normalizedQuery)
        );
        setSuggestionProvider('preview');
        setSuggestions(prioritizeStreetAddressFeatures(sampleSuggestions, query));
        setIsLoading(false);
        return;
      }
      try {
        const searchLocation = proximityLat !== null && proximityLng !== null
          ? { lat: proximityLat, lng: proximityLng }
          : { lat: 6.5244, lng: 3.3792 };
        const params = new URLSearchParams({
          q: query,
          limit: '10',
          lat: String(searchLocation.lat),
          lon: String(searchLocation.lng)
        });
        const data = await apiRequest(`/api/geocode/search?${params}`, {
          method: 'GET',
          signal: controller.signal
        });
        setSuggestionProvider(data.provider || 'photon');
        setSuggestions(prioritizeStreetAddressFeatures(data.features || [], query));
      } catch (lookupError) {
        if (!controller.signal.aborted) {
          console.error('Address suggestion lookup error:', lookupError);
          setSuggestions([]);
          setError(lookupError.message || 'Address suggestions are unavailable right now.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [value, isOpen, proximityLat, proximityLng]);

  return (
    <div className="relative z-20 min-w-0 flex-1">
      <input
        id={id}
        type="text"
        value={value}
        onFocus={() => setIsOpen(true)}
        onBlur={() => window.setTimeout(() => setIsOpen(false), 150)}
        onChange={(event) => {
          onChange(event.target.value);
          setSuggestions([]);
          setSuggestionProvider('photon');
          setIsLoading(false);
          setError('');
          setIsOpen(true);
        }}
        placeholder={placeholder}
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={isOpen && suggestions.length > 0}
        aria-controls={id ? `${id}-suggestions` : undefined}
        className={inputClassName}
        style={inputStyle}
      />
      {isOpen && (isLoading || error || suggestions.length > 0 || value.trim().length >= 2) && (
        <div
          id={id ? `${id}-suggestions` : undefined}
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1 max-h-60 min-w-[min(100vw,18rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
        >
          {isLoading && <p className="px-3 py-2 text-[10px] text-slate-400">Searching addresses...</p>}
          {error && <p className="px-3 py-2 text-[10px] text-rose-300">{error}</p>}
          {suggestions.map((feature, index) => {
            const details = getAddressSuggestionDetails(feature);
            const label = [details.primary, details.secondary].filter(Boolean).join(', ');
            return (
              <button
                key={`${feature.properties.osm_type}-${feature.properties.osm_id}-${index}`}
                type="button"
                role="option"
                aria-selected="false"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  const [lng, lat] = feature.geometry.coordinates;
                  onSelect(label, { lat, lng });
                  setIsOpen(false);
                }}
                className="flex w-full items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-left text-slate-800 last:border-0 hover:bg-slate-50"
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#eef0f0] text-slate-600">
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[13px] font-semibold leading-snug">
                    {details.primary}
                  </span>
                  {details.secondary && (
                    <span className="mt-1 block break-words text-[11px] leading-snug text-slate-500">
                      {details.secondary}
                    </span>
                  )}
                </span>
                {proximityLat !== null && proximityLng !== null && (
                  <span className="shrink-0 self-start pt-1 text-[10px] font-medium text-slate-500">
                    {calcHaversineDistance(
                      proximityLat,
                      proximityLng,
                      feature.geometry.coordinates[1],
                      feature.geometry.coordinates[0]
                    ).toFixed(1)} km
                  </span>
                )}
              </button>
            );
          })}
          {!isLoading && !error && suggestions.length === 0 && value.trim().length >= 2 && (
            <p className="px-3 py-2 text-[10px] text-slate-400">No matching addresses found.</p>
          )}
          {suggestions.length > 0 && (
            <p className="px-3 py-1 text-[9px] text-slate-500">
              Address data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">OpenStreetMap contributors</a>
              {suggestionProvider === 'geoapify' && (
                <> · Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer" className="underline">Geoapify</a></>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// --- LOCAL STORAGE KEYS ---
const STORAGE_KEYS = { STOPS: 'lagos_circuit_stops' };
const DEMO_STOP_IDS = new Set(['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
const BRAND_LOGO_URL = brandLogo;
const ORG_LOGOS_STORAGE_KEY = 'tobs_circuit_org_logos';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const IS_LOCAL_WALKTHROUGH = import.meta.env.DEV
  && ['localhost', '127.0.0.1'].includes(window.location.hostname)
  && new URLSearchParams(window.location.search).has('preview')
  && !API_BASE_URL;
const IS_GITHUB_PAGES_DEMO = (window.location.hostname === 'deeril.github.io'
  || (import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview')))
  && !API_BASE_URL;
const PREVIEW_ADMIN = {
  id: 'preview-admin',
  name: 'Demo Dispatcher',
  email: 'dispatcher@example.test',
  role: 'ADMIN',
  orgName: 'DropLag Local Walkthrough',
  status: 'ACTIVE'
};
const PREVIEW_DRIVERS = [
  {
    id: 'preview-driver-bicycle',
    name: 'Rider One',
    email: 'rider1@example.test',
    role: 'DRIVER',
    orgName: PREVIEW_ADMIN.orgName,
    ownerAdminId: PREVIEW_ADMIN.id,
    zone: 'Lekki Phase 2',
    vehicleType: 'BICYCLE',
    vehicle: 'Bicycle',
    status: 'ACTIVE',
    isAvailable: true,
    lat: 6.4477,
    lng: 3.3905,
    speed: 0,
    isTracking: true,
    locationUpdatedAt: new Date().toISOString(),
    routeStatus: 'IDLE',
    isPreviewFixture: true
  },
  {
    id: 'preview-driver-motorcycle',
    name: 'Rider Two',
    email: 'rider2@example.test',
    role: 'DRIVER',
    orgName: PREVIEW_ADMIN.orgName,
    ownerAdminId: PREVIEW_ADMIN.id,
    zone: 'Lekki Phase 2',
    vehicleType: 'MOTORCYCLE',
    vehicle: 'Motorcycle',
    status: 'ACTIVE',
    isAvailable: true,
    lat: 6.4481,
    lng: 3.3912,
    speed: 0,
    isTracking: true,
    locationUpdatedAt: new Date().toISOString(),
    routeStatus: 'IDLE',
    isPreviewFixture: true
  },
  {
    id: 'preview-driver-car',
    name: 'Amina Bello',
    email: 'amina@example.test',
    role: 'DRIVER',
    orgName: PREVIEW_ADMIN.orgName,
    ownerAdminId: PREVIEW_ADMIN.id,
    zone: 'Lekki Phase 2',
    vehicleType: 'CAR',
    vehicle: 'Car',
    status: 'ACTIVE',
    isAvailable: true,
    lat: 6.4469,
    lng: 3.3899,
    speed: 0,
    isTracking: true,
    locationUpdatedAt: new Date().toISOString(),
    routeStatus: 'IDLE',
    isPreviewFixture: true
  }
];

function createPreviewStops() {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const lastWeek = new Date(now);
  lastWeek.setDate(lastWeek.getDate() - 4);
  return [
    {
      id: 'preview-delivered-today',
      name: 'Ikeja Preview Delivery',
      address: '15a Ero Close, Igbo Efon, Lekki Phase 2, Lagos',
      lat: 6.4474,
      lng: 3.3903,
      status: 'DELIVERED',
      deliveredAt: now.toISOString(),
      assignedDriverId: PREVIEW_DRIVERS[0].id,
      priority: 'NORMAL',
      packages: 1
    },
    {
      id: 'preview-delivered-yesterday',
      name: 'Lekki Phase 2 Delivery',
      address: '4a Ero Close, Igbo Efon, Lekki Phase 2, Lagos',
      lat: 6.4478,
      lng: 3.3908,
      status: 'DELIVERED',
      deliveredAt: yesterday.toISOString(),
      assignedDriverId: PREVIEW_DRIVERS[1].id,
      priority: 'NORMAL',
      packages: 1
    },
    {
      id: 'preview-delivered-last-week',
      name: 'Admiralty Way Delivery',
      address: '12 Admiralty Way, Lekki Phase 1, Lagos',
      lat: 6.4472,
      lng: 3.4741,
      status: 'DELIVERED',
      deliveredAt: lastWeek.toISOString(),
      assignedDriverId: PREVIEW_DRIVERS[2].id,
      priority: 'NORMAL',
      packages: 1
    }
  ];
}

function resizeLogoImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Choose an image file for the logo.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The selected logo could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The selected logo could not be opened.'));
      image.onload = () => {
        const maxDimension = 512;
        const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Image processing is unavailable in this browser.'));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function apiRequest(path, options = {}) {
  let response;
  const method = String(options.method || 'GET').toUpperCase();
  const publicMutation = [
    '/api/auth/login',
    '/api/auth/google',
    '/api/auth/register-admin',
    '/api/auth/register-driver',
    '/api/auth/register-passenger',
    '/api/auth/password-reset',
    '/api/auth/password-reset/complete'
  ].includes(path);
  try {
    let csrfToken = '';
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !publicMutation) {
      if (!csrfTokenRequest && !csrfTokenCache) {
        csrfTokenRequest = fetchWithRetry(`${API_BASE_URL}/api/auth/csrf`, {
          credentials: API_BASE_URL ? 'include' : 'same-origin'
        }).then(async tokenResponse => {
          const payload = await tokenResponse.json();
          if (!tokenResponse.ok) throw new Error(payload.error || 'Could not verify this session.');
          csrfTokenCache = payload.csrfToken;
        }).finally(() => {
          csrfTokenRequest = null;
        });
      }
      if (csrfTokenRequest) await csrfTokenRequest;
      csrfToken = csrfTokenCache;
    }
    response = await fetchWithRetry(`${API_BASE_URL}${path}`, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
      }
    });
    if (
      path === '/api/auth/login'
      || path === '/api/auth/google'
      || path === '/api/auth/register-admin'
      || path === '/api/auth/register-driver'
    ) {
      csrfTokenCache = '';
    }
    if (response.status === 401) csrfTokenCache = '';
    if (path === '/api/auth/logout' && response.ok) csrfTokenCache = '';
  } catch (error) {
    if (path.startsWith('/api/geocode/')) {
      throw new Error(`Address lookup failed: ${error.message}`);
    }
    throw new Error(`Could not reach the account API. Check the deployment and network connection. ${error.message}`);
  }
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json()
    : {};
  if (!response.ok) {
    if (response.status === 502 || response.status === 504) {
      if (path.startsWith('/api/geocode/')) {
        throw new Error(payload.error || 'The address search provider is temporarily unavailable.');
      }
      throw new Error('The deployment could not reach the account API. Confirm the latest deployment succeeded and check the service logs.');
    }
    throw new Error(payload.error || `Request failed (${response.status}).`);
  }
  if (!contentType.includes('application/json')) {
    throw new Error('The account API returned an unexpected response. Check the deployed API route.');
  }
  return payload;
}

// Haversine Distance Formula (Kilometers)
function calcHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const DEFAULT_MAPLIBRE_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const MAPLIBRE_STYLE_URL = import.meta.env.VITE_MAPLIBRE_STYLE_URL || DEFAULT_MAPLIBRE_STYLE_URL;
const MapLibreFleetMap = lazy(() => import('./MapLibreFleetMap.jsx'));

function parseMapCoordinates(location) {
  if (location && typeof location === 'object'
    && Number.isFinite(location.lat) && Number.isFinite(location.lng)
    && Math.abs(location.lat) <= 90 && Math.abs(location.lng) <= 180) {
    return { lat: location.lat, lng: location.lng };
  }
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(location || ''));
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : null;
}

function openStreetMapSearchUrl(query) {
  const url = new URL('https://www.openstreetmap.org/search');
  url.searchParams.set('query', String(query || ''));
  return url.toString();
}

function openStreetMapLocationUrl(location, zoom = 10) {
  const point = parseMapCoordinates(location);
  if (!point) return openStreetMapSearchUrl(location);
  return `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=${zoom}/${point.lat}/${point.lng}`;
}

function FleetMap(props) {
  return (
    <Suspense fallback={<div className="absolute inset-0 grid place-items-center bg-slate-100 text-xs font-semibold text-slate-600">Loading interactive map...</div>}>
      <MapLibreFleetMap
        {...props}
        styleUrl={MAPLIBRE_STYLE_URL}
        apiBaseUrl={API_BASE_URL}
      />
    </Suspense>
  );
}

function DeliveryRouteEstimate({ offer }) {
  const [routeState, setRouteState] = useState(null);
  const [errorState, setErrorState] = useState(null);
  const stop = offer.stop;
  const coordinatesValid = [stop.pickupLat, stop.pickupLng, stop.lat, stop.lng].every(Number.isFinite);
  const coordinatesKey = [stop.id, stop.pickupLat, stop.pickupLng, stop.lat, stop.lng].join(':');

  useEffect(() => {
    if (!coordinatesValid) return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams({
      fromLat: String(stop.pickupLat),
      fromLng: String(stop.pickupLng),
      toLat: String(stop.lat),
      toLng: String(stop.lng)
    });
    apiRequest(`/api/routing/route?${params}`, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setRouteState({ key: coordinatesKey, route: result });
          setErrorState(null);
        }
      })
      .catch(lookupError => {
        if (!controller.signal.aborted) {
          console.error('Could not calculate the delivery route estimate:', lookupError);
          setErrorState({ key: coordinatesKey, message: 'Road estimate unavailable.' });
        }
      });
    return () => controller.abort();
  }, [coordinatesKey, coordinatesValid, stop.lat, stop.lng, stop.pickupLat, stop.pickupLng]);

  if (!coordinatesValid) return <p className="text-slate-500">Road estimate unavailable because coordinates are missing.</p>;
  if (errorState?.key === coordinatesKey) return <p className="text-slate-500">{errorState.message}</p>;
  const route = routeState?.key === coordinatesKey ? routeState.route : null;
  if (!route) return <p className="text-slate-500">Calculating delivery route...</p>;
  return (
    <div className="text-slate-500">
      {route.distanceKm.toFixed(1)} km · about {route.durationMinutes} min
      <span className="ml-1 text-[9px]">
        {route.mode === 'road' ? 'road estimate' : 'straight-line fallback'}
      </span>
      {route.warning && <p className="mt-1 text-[9px] text-amber-700">{route.warning}</p>}
    </div>
  );
}

function RoutePlannerApp() {
  // --- AUTH & PERSISTENCE STATES ---
  const invitationParams = new URLSearchParams(window.location.search);
  const invitationToken = invitationParams.get('invite') || '';
  const passwordResetToken = invitationParams.get('reset') || '';
  const [activePasswordResetToken, setActivePasswordResetToken] = useState(passwordResetToken);
  const [currentUser, setCurrentUser] = useState(readCachedSessionUser);
  const [notificationSettingsByUser, setNotificationSettingsByUser] = useState({});
  const currentNotificationSettings = notificationSettingsByUser[currentUser?.id] || {};
  const notificationSoundId = currentNotificationSettings.soundId || getSavedNotificationSound(currentUser?.id);
  const notificationAudioReady = currentNotificationSettings.audioReady === true;
  const notificationAudioError = currentNotificationSettings.audioError || '';
  const notificationPreferenceError = currentNotificationSettings.preferenceError || '';
  const updateNotificationSetting = useCallback((key, value) => {
    if (!currentUser?.id) return;
    setNotificationSettingsByUser(previous => ({
      ...previous,
      [currentUser.id]: { ...previous[currentUser.id], [key]: value }
    }));
  }, [currentUser?.id]);
  const notificationAudioRef = useRef(null);
  const knownAdminNotificationIdsRef = useRef(null);
  const knownAcceptedDeliveryOfferIdsRef = useRef(null);
  const riderSearchSoundRef = useRef({ generation: 0, stop: null });
  const stopRiderSearchSound = useCallback(() => {
    riderSearchSoundRef.current.generation += 1;
    riderSearchSoundRef.current.stop?.();
    riderSearchSoundRef.current.stop = null;
  }, []);
  const startRiderSearchSoundLoop = useCallback(() => {
    stopRiderSearchSound();
    const soundGeneration = riderSearchSoundRef.current.generation;
    unlockNotificationAudio(notificationAudioRef)
      .then(audioContext => {
        if (soundGeneration !== riderSearchSoundRef.current.generation) return;
        riderSearchSoundRef.current.stop = startRiderSearchSound(audioContext);
        updateNotificationSetting('audioReady', true);
        updateNotificationSetting('audioError', '');
      })
      .catch(error => {
        console.warn('Could not start rider search sound:', error);
        updateNotificationSetting('audioError', error.message);
      });
  }, [stopRiderSearchSound, updateNotificationSetting]);
  const playRiderSearchCue = useCallback(soundType => {
    unlockNotificationAudio(notificationAudioRef)
      .then(audioContext => {
        playRiderSearchSound(audioContext, soundType);
        updateNotificationSetting('audioReady', true);
        updateNotificationSetting('audioError', '');
      })
      .catch(error => {
        console.warn(`Could not play rider search ${soundType} sound:`, error);
        updateNotificationSetting('audioError', error.message);
      });
  }, [updateNotificationSetting]);
  const [isDarkMode, setIsDarkMode] = useState(() => localStorage.getItem('droplag_theme') === 'dark');
  const [isAdminDarkMode, setIsAdminDarkMode] = useState(() =>
    localStorage.getItem('droplag_admin_theme') === 'dark'
  );
  const [isPreviewSession, setIsPreviewSession] = useState(false);
  const [users, setUsers] = useState([]);

  const [stops, setStops] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.STOPS);
    return saved ? JSON.parse(saved).filter(stop => !DEMO_STOP_IDS.has(stop.id)) : [];
  });
  const [routeDataReady, setRouteDataReady] = useState(false);
  const [credentialsReady, setCredentialsReady] = useState(() =>
    Boolean(readCachedSessionUser())
  );
  const [sessionValidated, setSessionValidated] = useState(false);
  const [loginLocationNoticeDismissedFor, setLoginLocationNoticeDismissedFor] = useState('');
  const [loginLocationNoticeFeedback, setLoginLocationNoticeFeedback] = useState('');
  const loginLocationNoticeHandledRef = useRef('');
  const [showBrandSplash, setShowBrandSplash] = useState(true);
  const [logoUploadError, setLogoUploadError] = useState('');

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.STOPS, JSON.stringify(stops));
  }, [stops]);

  useEffect(() => {
    localStorage.setItem('droplag_theme', isDarkMode ? 'dark' : 'light');
  }, [isDarkMode]);

  useEffect(() => {
    localStorage.setItem('droplag_admin_theme', isAdminDarkMode ? 'dark' : 'light');
  }, [isAdminDarkMode]);

  useEffect(() => {
    const syncStoredStops = (event) => {
      if (event.key !== STORAGE_KEYS.STOPS || !event.newValue) return;
      try {
        setStops(JSON.parse(event.newValue).filter(stop => !DEMO_STOP_IDS.has(stop.id)));
      } catch (error) {
        console.error('Could not synchronize route stops from another tab:', error);
      }
    };
    window.addEventListener('storage', syncStoredStops);
    return () => window.removeEventListener('storage', syncStoredStops);
  }, []);

  // Auth Form State
  const [authTab, setAuthTab] = useState(invitationToken ? 'REGISTER' : 'LOGIN'); // 'LOGIN' or 'REGISTER'
  const [authRole, setAuthRole] = useState('DRIVER'); // 'ADMIN', 'DRIVER', or 'PASSENGER'
  const [rememberLogin, setRememberLogin] = useState(true);
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [pendingGoogleCredential, setPendingGoogleCredential] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showPasswordHelp, setShowPasswordHelp] = useState(Boolean(passwordResetToken));
  const [passwordHelpEmail, setPasswordHelpEmail] = useState('');
  const [passwordHelpMessage, setPasswordHelpMessage] = useState('');
  const [passwordResetCode, setPasswordResetCode] = useState('');
  const [passwordResetCodeSent, setPasswordResetCodeSent] = useState(Boolean(passwordResetToken));
  const [resetPassword, setResetPassword] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [passwordResetComplete, setPasswordResetComplete] = useState(false);
  const [orgLogoStore, setOrgLogoStore] = useState(() => {
    const saved = localStorage.getItem(ORG_LOGOS_STORAGE_KEY);
    return saved ? JSON.parse(saved) : { byOrg: {}, byEmail: {} };
  });
  useEffect(() => {
    localStorage.setItem(ORG_LOGOS_STORAGE_KEY, JSON.stringify(orgLogoStore));
  }, [orgLogoStore]);
  const [activeAdminView, setActiveAdminView] = useState('OVERVIEW');
const [registerForm, setRegisterForm] = useState(() => ({
  name: '',
  email: '',
  password: '',
  orgName: '',
  inviteToken: invitationToken,
  zone: '',
  vehicle: '',
  vehicleType: '',
  phone: ''
}));
const [driverApplicationForm, setDriverApplicationForm] = useState(EMPTY_DRIVER_APPLICATION);
const [driverApplicationSaving, setDriverApplicationSaving] = useState(false);
const [driverApplicationError, setDriverApplicationError] = useState('');
const [openDriverApplicationDocument, setOpenDriverApplicationDocument] = useState(null);
const [driverApplicationDocumentDecisions, setDriverApplicationDocumentDecisions] = useState({
  terms: null,
  dataNotice: null
});
const [payoutForm, setPayoutForm] = useState({ bankName: '', bankAccountNumber: '' });
const [payoutSaving, setPayoutSaving] = useState(false);
const [payoutNotice, setPayoutNotice] = useState('');
const [payoutError, setPayoutError] = useState('');

const [showRegisterPassword, setShowRegisterPassword] = useState(false);
const [showConfirmPassword, setShowConfirmPassword] = useState(false);
const [confirmPassword, setConfirmPassword] = useState('');

const [authError, setAuthError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      try {
        const { user } = await apiRequest('/api/auth/session');
        if (!cancelled) {
          if (user.role === 'ADMIN') setActiveAdminView('OVERVIEW');
          setCurrentUser(user);
          cacheSessionUser(user);
        }
      } catch (error) {
        if (!IS_GITHUB_PAGES_DEMO && error.message !== 'No active session.') {
          console.error('Could not restore the signed-in session:', error);
          if (!cancelled) setAuthError(`Account service unavailable: ${error.message}`);
        } else if (error.message === 'No active session.' && !cancelled) {
          setCurrentUser(null);
          cacheSessionUser(null);
        }
      } finally {
        if (!cancelled) {
          setCredentialsReady(true);
          setSessionValidated(true);
        }
      }
    };

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionValidated || !credentialsReady) return;
    if (!currentUser?.id || !['ADMIN', 'DRIVER'].includes(currentUser.role) || isPreviewSession) {
      loginLocationNoticeHandledRef.current = '';
      return;
    }

    const loginKey = `${currentUser.id}:${currentUser.role}`;
    if (loginLocationNoticeHandledRef.current === loginKey) return;
    loginLocationNoticeHandledRef.current = loginKey;

    if (typeof window.Notification === 'undefined') {
      return;
    }

    if (window.Notification.permission === 'granted') {
      try {
        showLiveLocationLoginNotification(currentUser.role);
      } catch (error) {
        console.error('Could not show the live-location login notification:', error);
      }
    }
  }, [
    credentialsReady,
    currentUser?.id,
    currentUser?.role,
    isPreviewSession,
    sessionValidated
  ]);

  useEffect(() => {
    if (!currentUser?.id) return;
    knownAdminNotificationIdsRef.current = null;
    knownAcceptedDeliveryOfferIdsRef.current = null;
    stopRiderSearchSound();
  }, [currentUser?.id, stopRiderSearchSound]);

  useEffect(() => {
    if (currentUser?.role !== 'ADMIN') return undefined;
    let active = true;
    const unlock = () => {
      unlockNotificationAudio(notificationAudioRef)
        .then(audioContext => {
          if (active) updateNotificationSetting('audioReady', audioContext.state === 'running');
        })
        .catch(error => {
          console.warn('Notification sound is unavailable:', error);
          if (active) updateNotificationSetting('audioError', error.message);
        });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      active = false;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      notificationAudioRef.current?.close().catch(error => {
        console.warn('Could not close notification audio:', error);
      });
      notificationAudioRef.current = null;
    };
  }, [currentUser?.id, currentUser?.role, updateNotificationSetting]);

  useEffect(() => {
    if (!currentUser?.id || !['ADMIN', 'DRIVER'].includes(currentUser.role) || isPreviewSession) return undefined;
    let cancelled = false;
    let refreshing = false;
    const refreshAccountData = async () => {
      if (!isAppVisible() || refreshing) return;
      refreshing = true;
      try {
        const [accountData, routeData] = await Promise.all([
          apiRequest('/api/users'),
          apiRequest('/api/stops')
        ]);
        if (!cancelled) {
          setUsers(accountData.users);
          setStops(previous => JSON.stringify(previous) === JSON.stringify(routeData.stops)
            ? previous
            : routeData.stops);
          setRouteDataReady(true);
        }
      } catch (error) {
        console.error('Could not refresh account data:', error);
        if (!cancelled) setAuthError(`Account data could not be loaded: ${error.message}`);
      } finally {
        refreshing = false;
      }
    };
    refreshAccountData();
    document.addEventListener('visibilitychange', refreshAccountData);
    const refreshInterval = window.setInterval(refreshAccountData, 15_000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refreshAccountData);
      window.clearInterval(refreshInterval);
    };
  }, [currentUser?.id, currentUser?.role, isPreviewSession]);

  useEffect(() => {
    if (!currentUser?.id || currentUser.role !== 'ADMIN' || isPreviewSession) {
      setDispatchNotifications([]);
      return undefined;
    }
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || !isAppVisible()) return;
      refreshing = true;
      try {
        const { notifications } = await apiRequest('/api/dispatch/notifications');
        if (active) {
          if (currentUser.role === 'ADMIN') {
            const knownIds = knownAdminNotificationIdsRef.current;
            if (knownIds) {
              for (const notification of notifications) {
                if (!knownIds.has(notification.notification_id)
                  && !notification.read_at) {
                  unlockNotificationAudio(notificationAudioRef)
                    .then(audioContext => {
                      playNotificationSound(audioContext, notificationSoundId);
                      updateNotificationSetting('audioReady', true);
                      updateNotificationSetting('audioError', '');
                    })
                    .catch(error => {
                      console.warn('Could not play admin notification sound:', error);
                      updateNotificationSetting('audioError', error.message);
                    });
                }
              }
            }
            knownAdminNotificationIdsRef.current = new Set(
              notifications.map(notification => notification.notification_id)
            );
          }
          setDispatchNotifications(notifications);
        }
      } catch (error) {
        console.error('Could not refresh dispatch notifications:', error);
      } finally {
        refreshing = false;
      }
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    const intervalId = window.setInterval(refresh, 10_000);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(intervalId);
    };
  }, [currentUser?.id, currentUser?.role, isPreviewSession, notificationSoundId, updateNotificationSetting]);

  useEffect(() => {
    if (!currentUser?.id || !routeDataReady || isPreviewSession
      || !['ADMIN', 'DRIVER'].includes(currentUser.role)) return undefined;
    const timerId = window.setTimeout(() => {
      apiRequest('/api/stops', {
        method: 'PUT',
        body: JSON.stringify({ stops })
      }).then(({ users: updatedUsers }) => {
        if (Array.isArray(updatedUsers)) setUsers(updatedUsers);
      }).catch(error => {
        console.error('Could not synchronize route stops with the fleet:', error);
        setAuthError(`Route changes could not be saved: ${error.message}`);
      });
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [stops, routeDataReady, currentUser?.id, currentUser?.role, isPreviewSession]);

  useEffect(() => {
    if (!currentUser?.id || !['ADMIN', 'DRIVER'].includes(currentUser.role) || isPreviewSession) {
      setDeliveryOffers([]);
      return undefined;
    }

    let cancelled = false;
    let refreshing = false;
    const refreshDeliveryOffers = async () => {
      if (!isAppVisible() || refreshing) return;
      refreshing = true;
      try {
        const { offers } = await apiRequest('/api/delivery-offers');
        if (cancelled) return;
        setDeliveryOffers(offers);
        if (currentUser.role === 'ADMIN') {
          const acceptedOffers = offers.filter(offer => offer.status === 'ACCEPTED');
          const knownAcceptedIds = knownAcceptedDeliveryOfferIdsRef.current;
          const nextKnownAcceptedIds = new Set(knownAcceptedIds || []);
          if (knownAcceptedIds) {
            for (const offer of acceptedOffers) {
              if (!knownAcceptedIds.has(offer.id)) {
                stopRiderSearchSound();
                playRiderSearchCue('found');
              }
            }
          }
          acceptedOffers.forEach(offer => nextKnownAcceptedIds.add(offer.id));
          knownAcceptedDeliveryOfferIdsRef.current = nextKnownAcceptedIds;
          if (acceptedOffers.length > 0) {
            const assignedRiderId = acceptedOffers.find(offer => offer.rider?.id)?.rider.id;
            if (assignedRiderId) setActiveDriverId(assignedRiderId);
            const acceptedOffer = acceptedOffers.find(offer => offer.stop?.id);
            if (acceptedOffer) {
              const acceptedRiderName = acceptedOffer.rider?.name || 'The driver';
              setDeliverySearchFeedback({
                stopId: acceptedOffer.stop.id,
                state: 'accepted',
                message: `${acceptedRiderName} accepted the delivery. Their live approach to pickup is shown on the map while location sharing is active.`
              });
            }
            setStops(previous => {
              const acceptedByStop = new Map(acceptedOffers.map(offer => [offer.stop.id, offer.stop]));
              return previous.map(stop => acceptedByStop.has(stop.id)
                ? { ...stop, ...acceptedByStop.get(stop.id) }
                : stop);
            });
            setUsers(previous => {
              const ridersById = new Map(acceptedOffers
                .filter(offer => offer.rider)
                .map(offer => [offer.rider.id, offer.rider]));
              return previous.map(user => ridersById.has(user.id)
                ? { ...user, ...ridersById.get(user.id) }
                : user);
            });
          }
        }
        setDeliveryOfferError('');
      } catch (error) {
        console.error('Could not refresh delivery offers:', error);
        if (!cancelled) setDeliveryOfferError(`Delivery offers could not be refreshed: ${error.message}`);
      } finally {
        refreshing = false;
      }
    };

    refreshDeliveryOffers();
    document.addEventListener('visibilitychange', refreshDeliveryOffers);
    const refreshInterval = window.setInterval(refreshDeliveryOffers, 5_000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refreshDeliveryOffers);
      window.clearInterval(refreshInterval);
    };
  }, [
    currentUser?.id,
    currentUser?.role,
    isPreviewSession,
    playRiderSearchCue,
    stopRiderSearchSound
  ]);

  useEffect(() => {
    if (currentUser?.role !== 'ADMIN' || isPreviewSession) return undefined;
    let cancelled = false;
    let retryTimer;
    let retryDelay = 5_000;
    const loadPreferences = async () => {
      try {
        const { allowsCrossBusinessBatch, pickupRadiusKm } = await apiRequest('/api/dispatch/business-preferences');
        if (cancelled) return;
        setBusinessBatchConsent(allowsCrossBusinessBatch === true);
        setPickupRadiusKm([3, 5, 7, 10].includes(pickupRadiusKm) ? pickupRadiusKm : 7);
        setDeliveryOfferError(currentError => (
          currentError?.startsWith('Dispatch preferences could not be loaded:') ? '' : currentError
        ));
      } catch (error) {
        console.error('Could not load cross-business batching consent:', error);
        if (cancelled) return;
        setDeliveryOfferError(`Dispatch preferences could not be loaded: ${error.message}`);
        retryTimer = window.setTimeout(loadPreferences, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60_000);
      }
    };
    void loadPreferences();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [currentUser?.id, currentUser?.role, isPreviewSession]);

  useEffect(() => {
    if (currentUser?.role !== 'DRIVER') return;
    setDispatchProfileForm({
      maxPackageCount: currentUser.maxPackageCount ?? '',
      maxPackageWeightKg: currentUser.maxPackageWeightKg ?? '',
      maxPackageSize: currentUser.maxPackageSize ?? '',
      acceptsCrossBusinessBatches: currentUser.acceptsCrossBusinessBatches === true
    });
  }, [
    currentUser?.id,
    currentUser?.maxPackageCount,
    currentUser?.maxPackageWeightKg,
    currentUser?.maxPackageSize,
    currentUser?.acceptsCrossBusinessBatches,
    currentUser?.role
  ]);

  useEffect(() => {
    if (currentUser?.role !== 'ADMIN' || isPreviewSession) {
      setDispatchMapRiders([]);
      setDispatchMapError('');
      return undefined;
    }

    let cancelled = false;
    let refreshing = false;
    const refreshMapRiders = async () => {
      if (refreshing || !isAppVisible()) return;
      refreshing = true;
      try {
        const { riders } = await apiRequest('/api/dispatch/map-riders');
        if (cancelled) return;
        setDispatchMapRiders(Array.isArray(riders) ? riders : []);
        setDispatchMapError('');
      } catch (error) {
        console.error('Could not refresh authorized rider map locations:', error);
        if (!cancelled) setDispatchMapError('Rider locations could not be refreshed. Showing the last known positions.');
      } finally {
        refreshing = false;
      }
    };

    refreshMapRiders();
    document.addEventListener('visibilitychange', refreshMapRiders);
    const refreshInterval = window.setInterval(refreshMapRiders, 15_000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refreshMapRiders);
      window.clearInterval(refreshInterval);
    };
  }, [currentUser?.id, currentUser?.role, isPreviewSession]);

  useEffect(() => {
    if (!['ADMIN', 'DRIVER'].includes(currentUser?.role) || isPreviewSession) return undefined;
    const socket = createRealtimeSocket();
    const applyDriverLocation = event => {
      setDispatchMapRiders(previous => applyBusinessRiderLocation(previous, event, currentUser.id));
    };
    const refreshStopsForRoute = async event => {
      if (event?.riderId !== currentUser.id && currentUser.role === 'DRIVER') return;
      try {
        const { stops: updatedStops } = await apiRequest('/api/stops');
        setStops(previous => JSON.stringify(previous) === JSON.stringify(updatedStops)
          ? previous
          : updatedStops);
      } catch (error) {
        console.error('Could not refresh the route after a live dispatch update:', error);
      }
    };
    const showIncomingNotification = (title, body, tag) => {
      showBrowserNotification(title, { body, tag, userId: currentUser.id }).catch(error => {
        console.error('Could not display a browser notification:', error);
      });
    };
    const showIncomingCall = call => {
      if (call?.recipient_id !== currentUser.id) return;
      showIncomingNotification(
        'Incoming voice call',
        `${call.callerName || 'DropLag user'} is calling.`,
        `call-${call.call_id}`
      );
    };
    const showIncomingMessage = message => {
      if (!message || message.sender_id === currentUser.id) return;
      showIncomingNotification(
        'New message',
        'Open DropLag to view your message.',
        `message-${message.message_id || message.client_message_id || 'new'}`
      );
    };
    const showIncomingOffer = offer => {
      if (currentUser.role !== 'DRIVER') return;
      showIncomingNotification(
        'New delivery offer',
        `${offer.businessName || 'DropLag dispatch'} sent you a delivery offer.`,
        `offer-${offer.offerId}`
      );
    };
    if (currentUser.role === 'ADMIN') socket.on('driver:location', applyDriverLocation);
    socket.on('dispatch:route-updated', refreshStopsForRoute);
    socket.on('dispatch:call:incoming', showIncomingCall);
    socket.on('dispatch:offer:incoming', showIncomingOffer);
    socket.on('dispatch:message', showIncomingMessage);
    socket.on('dispatch:driver-message', showIncomingMessage);
    socket.on('connect_error', error => {
      console.warn('Live map updates are unavailable; continuing with periodic location refreshes.', error.message);
    });
    return () => {
      socket.off('driver:location', applyDriverLocation);
      socket.off('dispatch:route-updated', refreshStopsForRoute);
      socket.off('dispatch:call:incoming', showIncomingCall);
      socket.off('dispatch:offer:incoming', showIncomingOffer);
      socket.off('dispatch:message', showIncomingMessage);
      socket.off('dispatch:driver-message', showIncomingMessage);
      socket.disconnect();
    };
  }, [currentUser?.id, currentUser?.role, isPreviewSession]);

  useEffect(() => {
    const handleCheckboxChange = event => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') {
        vibrateToggle();
      }
    };
    const handleToggleClick = event => {
      const target = event.target instanceof Element
        ? event.target.closest('[role="switch"], [aria-pressed], [aria-expanded], [data-haptic-toggle]')
        : null;
      if (target) vibrateToggle();
    };
    document.addEventListener('change', handleCheckboxChange, true);
    document.addEventListener('click', handleToggleClick, true);
    return () => {
      document.removeEventListener('change', handleCheckboxChange, true);
      document.removeEventListener('click', handleToggleClick, true);
    };
  }, []);

  useEffect(() => {
    if (!invitationToken) return undefined;
    let cancelled = false;
    apiRequest(`/api/invitations/${encodeURIComponent(invitationToken)}`)
      .then(({ email, orgName }) => {
        if (cancelled) return;
        setRegisterForm(prev => ({ ...prev, inviteToken: invitationToken, email, orgName }));
        setAuthError('');
        document.title = `Apply to drive with ${orgName} | DropLag`;
      })
      .catch(error => {
        if (!cancelled) setAuthError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [invitationToken]);

  // --- APP DASHBOARD STATES ---
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [showCandidateMap, setShowCandidateMap] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef(null);
  const [supportChatOpen, setSupportChatOpen] = useState(false);
  const [supportThreads, setSupportThreads] = useState([]);
  const [supportThreadId, setSupportThreadId] = useState('');
  const [supportDraft, setSupportDraft] = useState('');
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportError, setSupportError] = useState('');
  useEffect(() => {
    if (!supportChatOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = event => {
      if (event.key === 'Escape') setSupportChatOpen(false);
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [supportChatOpen]);
  const [activeDriverId, setActiveDriverId] = useState('');
  const [selectedStopId, setSelectedStopId] = useState(null);
  const [recentStopIds, setRecentStopIds] = useState([]);
  const [driverRouteDetailStopId, setDriverRouteDetailStopId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dashboardSearchQuery, setDashboardSearchQuery] = useState('');

  const rememberRecentStop = stopId => {
    if (!stopId) return;
    setRecentStopIds(previous => [stopId, ...previous.filter(id => id !== stopId)].slice(0, 3));
  };

  useEffect(() => {
    if (!profileMenuOpen) return undefined;

    const closeOnOutsideClick = (event) => {
      const clickedInsideButton = profileMenuRef.current?.contains(event.target);
      const clickedInsideMenu = document.querySelector('.profile-menu')?.contains(event.target);

      if (!clickedInsideButton && !clickedInsideMenu) {
        setProfileMenuOpen(false);
      }
    };

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!currentUser || !['ADMIN', 'DRIVER'].includes(currentUser.role)) return undefined;

    let cancelled = false;
    apiRequest('/api/super-admin/customer-care?view=threads')
      .then(({ threads = [] }) => {
        if (cancelled) return;
        setSupportThreads(threads);
      })
      .catch(() => {
        if (!cancelled) setSupportThreads([]);
      });

    return () => {
      cancelled = true;
    };
  }, [currentUser]);
  // GPS State
  const [isGpsActive, setIsGpsActive] = useState(false);
  const [gpsPos, setGpsPos] = useState(null);
  const [gpsSpeed, setGpsSpeed] = useState(0);
  const [gpsStatus, setGpsStatus] = useState('Not sharing');
  const [gpsErrorMessage, setGpsErrorMessage] = useState('');
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [clockNow, setClockNow] = useState(() => Date.now());
  const lastLocationSyncRef = useRef(0);
  const watchIdRef = useRef(null);
  const routeOriginWatchIdRef = useRef(null);
  const lastRouteOriginGeocodeRef = useRef(0);
  const gpsPositionRef = useRef(null);
  const locationHeartbeatRef = useRef(null);
  const locationRetryTimeoutRef = useRef(null);
  const gpsSessionRef = useRef(0);
  const gpsResumeAttemptedForRef = useRef('');
  const toggleGpsBroadcastRef = useRef(null);

  useEffect(() => () => {
    gpsSessionRef.current += 1;
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    if (locationHeartbeatRef.current !== null) {
      window.clearInterval(locationHeartbeatRef.current);
    }
    if (locationRetryTimeoutRef.current !== null) {
      window.clearTimeout(locationRetryTimeoutRef.current);
    }
    if (routeOriginWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(routeOriginWatchIdRef.current);
    }
  }, []);

  useEffect(() => {
    const timerId = window.setInterval(() => setClockNow(Date.now()), 15_000);
    return () => window.clearInterval(timerId);
  }, []);

  // Modals
  const [showDeliveryTypePicker, setShowDeliveryTypePicker] = useState(false);
  const [showAddStopModal, setShowAddStopModal] = useState(false);
  const [showDeliveryMap, setShowDeliveryMap] = useState(false);
  const [showSendReceiveModal, setShowSendReceiveModal] = useState(false);
  const [isDropLagSendFlow, setIsDropLagSendFlow] = useState(false);
  const [dropLagDeliveryMode, setDropLagDeliveryMode] = useState('SEND');
  const [cancelRiderStage, setCancelRiderStage] = useState('');
  const [cancelRiderReason, setCancelRiderReason] = useState('');
  const [cancellingBookingRider, setCancellingBookingRider] = useState(false);
  const [deliveryBookingStep, setDeliveryBookingStep] = useState('RIDE');
  const [deliveryBookingStopId, setDeliveryBookingStopId] = useState('');
  const [deliveryBookingSheetExpanded, setDeliveryBookingSheetExpanded] = useState(true);
  const [selectedBookingRiderId, setSelectedBookingRiderId] = useState('');
  const [selectedRiderChatDeliveryId, setSelectedRiderChatDeliveryId] = useState('');
  const [selectedBookingRiderRouteStopId, setSelectedBookingRiderRouteStopId] = useState('');
  const [riderDirectoryFilter, setRiderDirectoryFilter] = useState('AVAILABLE');
  const deliverySheetPointerYRef = useRef(null);
  const [deliveryOfferError, setDeliveryOfferError] = useState('');
  const [creatingDelivery, setCreatingDelivery] = useState(false);
  const [deliveryOffers, setDeliveryOffers] = useState([]);
  const [assignmentActionError, setAssignmentActionError] = useState('');
  const [cancellingAssignmentId, setCancellingAssignmentId] = useState('');
  const [dispatchMapRiders, setDispatchMapRiders] = useState([]);
  const [dispatchMapError, setDispatchMapError] = useState('');
  const [marketplaceResult, setMarketplaceResult] = useState({ key: '', drivers: [] });
  const [marketplaceRefreshNonce, setMarketplaceRefreshNonce] = useState(0);
  const [isRefreshingMarketplace, setIsRefreshingMarketplace] = useState(false);
  const [routeSequenceSaving, setRouteSequenceSaving] = useState(false);
  const [routeSequenceSummary, setRouteSequenceSummary] = useState(null);
  const [deliverySearchFeedback, setDeliverySearchFeedback] = useState(null);
  const [riderSearchNow, setRiderSearchNow] = useState(Date.now());
  const riderSearchRef = useRef({ generation: 0, timerId: null });
  const riderSearchCountdownSeconds = deliverySearchFeedback?.retryAt
    ? Math.max(0, Math.ceil((deliverySearchFeedback.retryAt - riderSearchNow) / 1_000))
    : 0;
  const [respondingOfferId, setRespondingOfferId] = useState('');
  const [dispatchNotifications, setDispatchNotifications] = useState([]);
  const [dispatchNotificationDeliveryId, setDispatchNotificationDeliveryId] = useState('');
  const [dispatchNotificationError, setDispatchNotificationError] = useState('');
  const [clearingDispatchNotificationId, setClearingDispatchNotificationId] = useState('');
  const [clearingAllDispatchNotifications, setClearingAllDispatchNotifications] = useState(false);
  useEffect(() => {
    if (deliverySearchFeedback?.state !== 'waiting') return undefined;
    const updateRiderSearchNow = () => setRiderSearchNow(Date.now());
    updateRiderSearchNow();
    const timerId = window.setInterval(updateRiderSearchNow, 1_000);
    return () => window.clearInterval(timerId);
  }, [deliverySearchFeedback?.retryAt, deliverySearchFeedback?.state]);

  useEffect(() => () => {
    if (riderSearchRef.current.timerId !== null) {
      window.clearTimeout(riderSearchRef.current.timerId);
    }
    stopRiderSearchSound();
  }, [stopRiderSearchSound]);

  const onNotificationSoundChange = soundId => {
    updateNotificationSetting('soundId', soundId);
    updateNotificationSetting('preferenceError', '');
    try {
      saveNotificationSound(currentUser?.id, soundId);
    } catch (error) {
      console.error('Could not save notification sound preference:', error);
      updateNotificationSetting('preferenceError', 'The sound choice could not be saved on this device.');
    }
  };
  const enableNotificationSound = async () => {
    updateNotificationSetting('audioError', '');
    try {
      await unlockNotificationAudio(notificationAudioRef);
      updateNotificationSetting('audioReady', true);
    } catch (error) {
      console.error('Could not enable admin notification sound:', error);
      updateNotificationSetting('audioError', error.message);
    }
  };
  const previewNotificationSound = async (soundId = notificationSoundId) => {
    updateNotificationSetting('audioError', '');
    try {
      const audioContext = await unlockNotificationAudio(notificationAudioRef);
      playNotificationSound(audioContext, soundId);
      updateNotificationSetting('audioReady', true);
    } catch (error) {
      console.error('Could not preview admin notification sound:', error);
      updateNotificationSetting('audioError', error.message);
    }
  };
  const markDispatchNotificationRead = async notification => {
    setDispatchNotificationError('');
    try {
      await apiRequest(`/api/dispatch/notifications/${encodeURIComponent(notification.notification_id)}/read`, {
        method: 'PATCH',
        body: JSON.stringify({})
      });
      setDispatchNotifications(previous => previous.map(item =>
        item.notification_id === notification.notification_id
          ? { ...item, read_at: new Date().toISOString() }
          : item
      ));
    } catch (error) {
      console.error('Could not mark dispatch notification as read:', error);
      setDispatchNotificationError(`Notification could not be marked read: ${error.message}`);
    }
  };
  const clearDispatchNotification = async notification => {
    setDispatchNotificationError('');
    setClearingDispatchNotificationId(notification.notification_id);
    try {
      await apiRequest(`/api/dispatch/notifications/${encodeURIComponent(notification.notification_id)}`, {
        method: 'DELETE'
      });
      setDispatchNotifications(previous => previous.filter(item =>
        item.notification_id !== notification.notification_id
      ));
    } catch (error) {
      console.error('Could not clear dispatch notification:', error);
      setDispatchNotificationError(`Notification could not be cleared: ${error.message}`);
    } finally {
      setClearingDispatchNotificationId('');
    }
  };
  const clearAllDispatchNotifications = async () => {
    setDispatchNotificationError('');
    setClearingAllDispatchNotifications(true);
    try {
      await apiRequest('/api/dispatch/notifications', { method: 'DELETE' });
      setDispatchNotifications([]);
    } catch (error) {
      console.error('Could not clear dispatch notifications:', error);
      setDispatchNotificationError(`Notifications could not be cleared: ${error.message}`);
    } finally {
      setClearingAllDispatchNotifications(false);
    }
  };
  const openDispatchNotification = notification => {
    setProfileMenuOpen(false);
    void markDispatchNotificationRead(notification);
    if (notification.delivery_id) {
      if (currentUser.role === 'ADMIN') {
        setDispatchNotificationDeliveryId(String(notification.delivery_id));
        setActiveAdminView('DELIVERIES');
        setMobileSidebarOpen(false);
      } else {
        setSelectedStopId(String(notification.delivery_id));
      }
    } else if (currentUser.role === 'ADMIN') {
      setActiveAdminView('NOTIFICATIONS');
      setMobileSidebarOpen(false);
    }
  };
  const [businessBatchConsent, setBusinessBatchConsent] = useState(false);
  const [pickupRadiusKm, setPickupRadiusKm] = useState(7);
  const [dispatchProfileSaving, setDispatchProfileSaving] = useState(false);
  const [dispatchProfileError, setDispatchProfileError] = useState('');
  const [dispatchProfileForm, setDispatchProfileForm] = useState({
    maxPackageCount: currentUser?.maxPackageCount ?? '',
    maxPackageWeightKg: currentUser?.maxPackageWeightKg ?? '',
    maxPackageSize: currentUser?.maxPackageSize ?? '',
    acceptsCrossBusinessBatches: currentUser?.acceptsCrossBusinessBatches === true
  });
  const [podStop, setPodStop] = useState(null);
  const [deliveryCompletion, setDeliveryCompletion] = useState(null);
  const [deliveryVerificationCodes, setDeliveryVerificationCodes] = useState({});
  const [deliveryCodeLookupState, setDeliveryCodeLookupState] = useState({});
  const [deliveryCodeInput, setDeliveryCodeInput] = useState('');
  const [verificationCodeIssuingId, setVerificationCodeIssuingId] = useState('');
  const [deliveryCodeCopiedId, setDeliveryCodeCopiedId] = useState('');
  const podDeliveryCodeLength = Number(podStop?.deliveryVerificationCodeLength) === 4 ? 4 : null;
  const podDeliveryCodeMaxLength = podDeliveryCodeLength || 6;
  const podIsDarkMode = currentUser?.role === 'DRIVER' ? isDarkMode : isAdminDarkMode;
  const podFieldClass = podIsDarkMode
    ? 'w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-slate-100 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none'
    : 'w-full rounded-xl border border-slate-200 bg-white p-3 text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none';
  const [newStopForm, setNewStopForm] = useState({
    pickupAddress: '',
    pickupLat: null,
    pickupLng: null,
    address: '',
    lat: null,
    lng: null,
    assignedDriverId: '',
    requiredVehicleType: '',
    priority: 'NORMAL',
    timeWindow: '10:00 - 13:00',
    packages: 1,
    packageDescription: '',
    packageWeightKg: '',
    packageSize: '',
    riderEarningsNgn: '',
    deadlineAt: ''
  });
  const [deliveryAddresses, setDeliveryAddresses] = useState(() => [createDeliveryAddressDraft()]);
  const [pickupLocationLoading, setPickupLocationLoading] = useState(false);
  const [pickupLocationError, setPickupLocationError] = useState('');
  const selectedDeliveryType = DELIVERY_TYPES.find(
    deliveryType => deliveryType.vehicleType === newStopForm.requiredVehicleType
  ) || null;
  const recentDeliveryStops = useMemo(() => {
    const seenAddresses = new Set();
    return [...stops]
      .sort((left, right) => {
        const leftDate = new Date(left.createdAt || left.createdOn || 0).getTime() || 0;
        const rightDate = new Date(right.createdAt || right.createdOn || 0).getTime() || 0;
        return rightDate - leftDate;
      })
      .filter(stop => {
        const address = String(stop.address || '').trim();
        const key = address.toLowerCase();
        if (!address || seenAddresses.has(key)) return false;
        seenAddresses.add(key);
        return true;
      })
      .slice(0, 3);
  }, [stops]);
  const [showStopDistances, setShowStopDistances] = useState(false);
  const [routeOrigins, setRouteOrigins] = useState(() => {
    const saved = localStorage.getItem('lagos_circuit_route_origins');
    return saved ? JSON.parse(saved) : {};
  });
  const [routeOriginCoordinates, setRouteOriginCoordinates] = useState(() => {
    const saved = localStorage.getItem('lagos_circuit_route_origin_coordinates');
    return saved ? JSON.parse(saved) : {};
  });
  const [currentLocationPoint, setCurrentLocationPoint] = useState(null);
  const routeOriginLookupRef = useRef(0);
  const routeOriginAddress = currentUser ? routeOrigins[currentUser.id] || '' : '';
  const marketplaceBusinessOrigin = currentUser ? routeOriginCoordinates[currentUser.id] : null;
  const marketplacePickup = Number.isFinite(newStopForm.pickupLat) && Number.isFinite(newStopForm.pickupLng)
    ? { lat: newStopForm.pickupLat, lng: newStopForm.pickupLng }
    : null;
  const marketplaceQuery = new URLSearchParams();
  marketplaceQuery.set('pickupRadiusKm', String(pickupRadiusKm));
  if (marketplaceBusinessOrigin) {
    marketplaceQuery.set('businessLat', String(marketplaceBusinessOrigin.lat));
    marketplaceQuery.set('businessLng', String(marketplaceBusinessOrigin.lng));
  }
  if (marketplacePickup) {
    marketplaceQuery.set('pickupLat', String(marketplacePickup.lat));
    marketplaceQuery.set('pickupLng', String(marketplacePickup.lng));
  }
  const marketplaceQueryString = marketplaceQuery.toString();
  const marketplaceResultKey = `${currentUser?.id || ''}:${marketplaceQueryString}`;
  const marketplaceDrivers = useMemo(() => {
    if (currentUser?.role !== 'ADMIN' || isPreviewSession || !marketplaceQueryString
      || marketplaceResult.key !== marketplaceResultKey) return [];
    return marketplaceResult.drivers;
  }, [
    currentUser?.role, isPreviewSession, marketplaceQueryString,
    marketplaceResult.key, marketplaceResult.drivers, marketplaceResultKey
  ]);
  useEffect(() => {
    if (currentUser?.role !== 'ADMIN' || isPreviewSession) {
      return undefined;
    }
    if (!marketplaceQueryString) return undefined;
    let cancelled = false;
    let refreshing = false;
    const refreshMarketplace = async () => {
      if (refreshing || !isAppVisible()) return;
      refreshing = true;
      try {
        const { drivers } = await apiRequest(`/api/marketplace/drivers?${marketplaceQueryString}`);
        if (cancelled) return;
        setMarketplaceResult({
          key: marketplaceResultKey,
          drivers: Array.isArray(drivers) ? drivers : []
        });
        setDeliveryOfferError(currentError =>
          currentError.startsWith('Available riders could not be refreshed:') ? '' : currentError
        );
      } catch (error) {
        console.error('Could not refresh nearby marketplace drivers:', error);
        if (!cancelled) {
          setDeliveryOfferError(`Available riders could not be refreshed: ${error.message}`);
        }
      } finally {
        refreshing = false;
        if (!cancelled) setIsRefreshingMarketplace(false);
      }
    };
    refreshMarketplace();
    document.addEventListener('visibilitychange', refreshMarketplace);
    const intervalId = window.setInterval(refreshMarketplace, 15_000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refreshMarketplace);
      window.clearInterval(intervalId);
    };
  }, [
    currentUser?.id, currentUser?.role, isPreviewSession, marketplaceQueryString,
    marketplaceResultKey, marketplaceRefreshNonce
  ]);
  useEffect(() => {
    if (currentUser?.role !== 'DRIVER' || currentUser.driverProfileComplete !== true || isPreviewSession) return;
    let cancelled = false;
    apiRequest('/api/users/me/payout')
      .then(details => {
        if (!cancelled) setPayoutForm({
          bankName: details.bankName || '',
          bankAccountNumber: details.bankAccountNumber || ''
        });
      })
      .catch(error => {
        console.error('Could not load private payout details:', error);
        if (!cancelled) setPayoutError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.role, currentUser?.driverProfileComplete, isPreviewSession]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhoto, setCustomerPhoto] = useState('');
  const [podError, setPodError] = useState('');
  const [podSaving, setPodSaving] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [signatureCaptured, setSignatureCaptured] = useState(false);

  // Signature Pad Canvas
  const canvasRef = useRef(null);
  const [isSigning, setIsSigning] = useState(false);
  const [driverNotes, setDriverNotes] = useState('');
  const photoInputRef = useRef(null);

  // Current Active Driver List
  const driversList = useMemo(() => {
    return users.filter(u => u.role === 'DRIVER');
  }, [users]);
  const nearbyAvailableRiders = useMemo(() => {
    const pickup = Number.isFinite(newStopForm.pickupLat) && Number.isFinite(newStopForm.pickupLng)
      ? { lat: newStopForm.pickupLat, lng: newStopForm.pickupLng }
      : routeOriginCoordinates[currentUser?.id];
    const searchPoints = [pickup].filter(point =>
      Number.isFinite(point?.lat) && Number.isFinite(point?.lng)
    );
    if (!searchPoints.length) return [];
    const marketplaceCandidateIds = new Set(marketplaceDrivers.map(rider => rider.id));
    const unavailableStatuses = new Set([
      'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
    ]);
    const mapRidersById = new Map(dispatchMapRiders.map(rider => [rider.id, rider]));
    const allDriversById = new Map(driversList.map(driver => [driver.id, driver]));
    for (const rider of marketplaceDrivers) {
      allDriversById.set(rider.id, {
        ...allDriversById.get(rider.id),
        ...rider,
        status: 'ACTIVE',
        isAvailable: rider.isAvailable !== false,
        isTracking: true
      });
      mapRidersById.set(rider.id, {
        ...mapRidersById.get(rider.id),
        ...rider,
        isAvailable: rider.isAvailable !== false,
        isTracking: true
      });
    }
    for (const mapRider of dispatchMapRiders) {
      if (!allDriversById.has(mapRider.id)) {
        allDriversById.set(mapRider.id, {
          ...mapRider,
          status: 'ACTIVE',
          routeStatus: 'IDLE'
        });
      }
    }
    return [...allDriversById.values()]
      .filter(driver => {
        const mapRider = mapRidersById.get(driver.id);
        const current = mapRider ? { ...driver, ...mapRider } : driver;
        const locationTimestamp = new Date(current.locationUpdatedAt || '').getTime();
        const locationIsFresh = (current.isPreviewFixture || (
          current.isTracking
          && Number.isFinite(locationTimestamp)
          && clockNow - locationTimestamp < 90_000
        ))
          && Number.isFinite(current.lat)
          && Number.isFinite(current.lng);
        const vehicleTypeMatches = !newStopForm.requiredVehicleType
          || String(current.vehicleType || current.vehicle_type || '').toUpperCase() === newStopForm.requiredVehicleType;
        const withinSearchRadius = marketplaceCandidateIds.has(current.id)
          || searchPoints.some(point =>
            calcHaversineDistance(point.lat, point.lng, current.lat, current.lng) <= pickupRadiusKm
          );
        return (current.status === 'ACTIVE' || current.status === undefined)
          && current.isAvailable === true
          && locationIsFresh
          && withinSearchRadius
          && (Number(current.pendingOfferCount) || 0) < MAX_PENDING_RIDER_OFFERS
          && vehicleTypeMatches;
      })
      .map(driver => {
        const current = mapRidersById.has(driver.id)
          ? { ...driver, ...mapRidersById.get(driver.id) }
          : driver;
        const distanceKm = marketplaceCandidateIds.has(current.id)
          && Number.isFinite(current.distanceKm)
          ? current.distanceKm
          : Math.min(...searchPoints.map(point =>
            calcHaversineDistance(point.lat, point.lng, current.lat, current.lng)
          ));
        return {
          ...current,
          status: driver.status,
          routeStatus: driver.routeStatus,
          activeDeliveryCount: Math.max(Number(current.activeDeliveryCount) || 0, stops.filter(stop =>
            stop.assignedDriverId === driver.id
            && !unavailableStatuses.has(String(stop.dispatchStatus || stop.status || '').toUpperCase())
          ).length),
          distanceKm,
          etaMinutes: Math.max(1, Math.ceil((distanceKm / 20) * 60))
        };
      })
      .sort((left, right) => left.distanceKm - right.distanceKm);
  }, [
    clockNow, currentUser?.id, dispatchMapRiders, driversList, marketplaceDrivers, newStopForm.pickupLat,
    newStopForm.pickupLng, newStopForm.requiredVehicleType, pickupRadiusKm, routeOriginCoordinates, stops
  ]);
  const bookingRiders = useMemo(() => {
    const ridersById = new Map(driversList.map(driver => [driver.id, driver]));
    for (const rider of dispatchMapRiders) {
      ridersById.set(rider.id, { ...ridersById.get(rider.id), ...rider });
    }
    for (const rider of marketplaceDrivers) {
      ridersById.set(rider.id, {
        ...ridersById.get(rider.id),
        ...rider,
        status: 'ACTIVE',
        routeStatus: 'IDLE',
        isAvailable: rider.isAvailable !== false,
        isTracking: true
      });
    }
    const pickup = {
      lat: newStopForm.pickupLat,
      lng: newStopForm.pickupLng
    };
    return [...ridersById.values()]
      .map(rider => ({
        ...rider,
        distanceKm: Number.isFinite(pickup.lat) && Number.isFinite(pickup.lng)
          && Number.isFinite(rider.lat) && Number.isFinite(rider.lng)
          ? calcHaversineDistance(pickup.lat, pickup.lng, rider.lat, rider.lng)
          : null
      }))
      .sort((left, right) => (left.distanceKm ?? Infinity) - (right.distanceKm ?? Infinity));
  }, [dispatchMapRiders, driversList, marketplaceDrivers, newStopForm.pickupLat, newStopForm.pickupLng]);
  const bookingRiderSummaries = useMemo(() => {
    const completedStatuses = new Set([
      'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
    ]);
    return bookingRiders.map(rider => {
      const allDeliveryStops = stops
        .filter(stop => stop.assignedDriverId === rider.id)
        .sort((left, right) =>
          (left.routeOrder ?? left.routeSequence ?? Number.MAX_SAFE_INTEGER)
            - (right.routeOrder ?? right.routeSequence ?? Number.MAX_SAFE_INTEGER)
        );
      const activeDeliveryStops = allDeliveryStops.filter(stop =>
        !completedStatuses.has(String(stop.dispatchStatus || '').toUpperCase())
        && !completedStatuses.has(String(stop.status || '').toUpperCase())
      );
      const routeStatus = String(rider.routeStatus || '').toUpperCase();
      const activeDeliveryCount = Math.max(
        activeDeliveryStops.length,
        Number(rider.activeDeliveryCount) || 0
      );
      return {
        ...rider,
        allDeliveryStops,
        activeDeliveryStops,
        activeDeliveryCount,
        isOutForDelivery: activeDeliveryCount > 0 || routeStatus === 'IN_PROGRESS'
      };
    });
  }, [bookingRiders, stops]);
  const nearbyAvailableRiderIds = useMemo(() => new Set(
    nearbyAvailableRiders
      .filter(rider => rider.isAvailable === true)
      .map(rider => rider.id)
  ), [nearbyAvailableRiders]);
  const ridersOutForDelivery = bookingRiderSummaries.filter(rider => rider.isOutForDelivery);
  const availableBookingRiders = filterRiderDirectory(
    bookingRiderSummaries,
    'AVAILABLE',
    nearbyAvailableRiderIds
  );
  const visibleBookingRiders = filterRiderDirectory(
    bookingRiderSummaries,
    riderDirectoryFilter,
    nearbyAvailableRiderIds
  );
  const selectedBookingRider = bookingRiderSummaries.find(rider => rider.id === selectedBookingRiderId);
  const selectedBookingRiderRouteStop = selectedBookingRider?.allDeliveryStops.find(stop =>
    stop.id === selectedBookingRiderRouteStopId
  ) || selectedBookingRider?.activeDeliveryStops[0] || selectedBookingRider?.allDeliveryStops[0] || null;
  const selectedBookingRiderMapStopId = selectedBookingRiderRouteStop?.id || null;
  const selectedRiderChatStop = selectedBookingRider?.activeDeliveryStops.find(stop =>
    stop.id === selectedRiderChatDeliveryId
  ) || selectedBookingRider?.activeDeliveryStops[0] || null;
  const retrieveDeliveryVerificationCode = async stopId => {
    if (!stopId || isPreviewSession || deliveryVerificationCodes[stopId]?.code
      || deliveryCodeLookupState[stopId]?.loading) return;
    setDeliveryCodeLookupState(previous => ({
      ...previous,
      [stopId]: { loading: true, error: '' }
    }));
    try {
      const result = await apiRequest(`/api/stops/${encodeURIComponent(stopId)}/verification-code`);
      setDeliveryVerificationCodes(previous => ({
        ...previous,
        [stopId]: { issued: result.issued === true, code: result.code }
      }));
      setDeliveryCodeLookupState(previous => ({
        ...previous,
        [stopId]: { loading: false, error: '' }
      }));
    } catch (error) {
      console.error('Could not retrieve recipient delivery code:', error);
      setDeliveryCodeLookupState(previous => ({
        ...previous,
        [stopId]: { loading: false, error: error.message }
      }));
    }
  };
  const selectedBookingRiderHasLocation = Number.isFinite(selectedBookingRider?.lat)
    && Number.isFinite(selectedBookingRider?.lng);
  const selectedBookingRiderLocationTimestamp = new Date(selectedBookingRider?.locationUpdatedAt || '').getTime();
  const selectedBookingRiderIsLive = selectedBookingRiderHasLocation
    && selectedBookingRider?.isTracking === true
    && Number.isFinite(selectedBookingRiderLocationTimestamp)
    && clockNow - selectedBookingRiderLocationTimestamp < 90_000;
  const selectedBookingRiderMapCenter = selectedBookingRiderHasLocation
    ? { lat: selectedBookingRider.lat, lng: selectedBookingRider.lng }
    : selectedBookingRiderRouteStop
      ? {
        lat: selectedBookingRiderRouteStop.lat ?? startDepot.lat,
        lng: selectedBookingRiderRouteStop.lng ?? startDepot.lng
      }
      : { lat: startDepot.lat, lng: startDepot.lng };
  // Current Selected Driver Object
  const selectedDriver = useMemo(() => {
    return driversList.find(d => d.id === activeDriverId) || driversList[0] || null;
  }, [driversList, activeDriverId]);
  const currentOrgLogo = currentUser
    ? orgLogoStore.byOrg[(currentUser.orgName || '').trim().toLowerCase()] || BRAND_LOGO_URL
    : BRAND_LOGO_URL;
  const driverRouteStops = stops.filter(stop => stop.assignedDriverId === currentUser?.id);
  const selectedDriverRouteDetail = currentUser?.role === 'DRIVER'
    ? driverRouteStops.find(stop => stop.id === driverRouteDetailStopId) || null
    : null;
  const driverRecord = users.find(user => user.id === currentUser?.id);
  const driverRouteStatus = driverRouteStops.length > 0 && (driverRecord?.routeStatus || currentUser?.routeStatus) === 'IDLE'
    ? 'PENDING'
    : driverRecord?.routeStatus || currentUser?.routeStatus || (driverRouteStops.length > 0 ? 'PENDING' : 'IDLE');
  const selectedDriverRouteStatus = selectedDriverRouteDetail
    ? ['DELIVERED', 'COMPLETED'].includes(String(selectedDriverRouteDetail.dispatchStatus || selectedDriverRouteDetail.status).toUpperCase())
      ? 'Delivered'
      : ['FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'].includes(String(selectedDriverRouteDetail.dispatchStatus || selectedDriverRouteDetail.status).toUpperCase())
        ? 'Failed'
        : String(selectedDriverRouteDetail.dispatchStatus || selectedDriverRouteDetail.status).toUpperCase() === 'IN_PROGRESS'
          || driverRouteStatus === 'IN_PROGRESS'
          ? 'On the way'
          : 'Not started'
    : '';
  const driverRouteStopCount = Math.max(driverRouteStops.length, driverRecord?.routeStopCount || 0);
  const hasPendingDriverRoute = currentUser?.role === 'DRIVER'
    && driverRouteStatus === 'PENDING'
    && driverRouteStops.length > 0;
  const activeChatStop = currentUser?.role === 'DRIVER'
    ? driverRouteStops.find(stop => stop.assignedDriverId === currentUser.id
      && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(stop.dispatchStatus))
    : stops.find(stop => stop.id === selectedStopId && stop.assignedDriverId
      && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(stop.dispatchStatus))
      || stops.find(stop => stop.assignedDriverId === activeDriverId
        && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(stop.dispatchStatus));
  const activeChatDriver = activeChatStop?.assignedDriverId
    ? users.find(user => user.id === activeChatStop.assignedDriverId)
    : null;
  const activeChatBusiness = activeChatStop?.ownerAdminId
    ? users.find(user => user.id === activeChatStop.ownerAdminId)
    : null;
  const bookingAcceptedOffer = deliveryOffers.find(offer =>
    offer.stop?.id === deliveryBookingStopId
    && offer.status === 'ACCEPTED'
  );
  const bookingStop = stops.find(stop => stop.id === deliveryBookingStopId);
  const activeDeliveryBookingStep = bookingAcceptedOffer
    && !['CHAT', 'RIDER_CHAT', 'RIDERS'].includes(deliveryBookingStep)
    ? 'MATCHED'
    : deliveryBookingStep;

  // Filtered Stops for Active Driver
  const activeDriverStops = useMemo(() => {
    const targetDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
    let base = stops.filter(s => s.assignedDriverId === targetDriverId);
    if (searchQuery) {
      base = base.filter(s =>
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.address.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }
    return base.map((stop, index) => ({ stop, index }))
      .sort((left, right) =>
        (left.stop.routeOrder ?? left.stop.routeSequence ?? Number.MAX_SAFE_INTEGER)
          - (right.stop.routeOrder ?? right.stop.routeSequence ?? Number.MAX_SAFE_INTEGER)
        || left.index - right.index
      )
      .map(entry => entry.stop);
  }, [stops, currentUser, activeDriverId, searchQuery]);
  const mapStop = stops.find(stop => stop.id === selectedStopId)
    || activeDriverStops.find(stop => stop.id === selectedStopId)
    || activeDriverStops.find(stop => stop.status !== 'DELIVERED')
    || activeDriverStops[0]
    || null;
  const selectedMapRider = dispatchMapRiders.find(driver => driver.id === activeDriverId)
    || (() => {
      const rider = marketplaceDrivers.find(driver => driver.id === activeDriverId);
      return rider ? { ...rider, isTracking: true, isAvailable: true } : undefined;
    })();
  const mapDriver = currentUser?.role === 'ADMIN'
    ? selectedMapRider ? { ...selectedDriver, ...selectedMapRider } : selectedDriver
    : currentUser;
  const mapDriverIsLive = Boolean(
    mapDriver?.isTracking &&
    mapDriver.locationUpdatedAt &&
    clockNow - new Date(mapDriver.locationUpdatedAt).getTime() < 90_000
  );
  const mapStopHasCoordinates = Number.isFinite(mapStop?.lat) && Number.isFinite(mapStop?.lng);
  const mapDriverHasCoordinates = Number.isFinite(mapDriver?.lat) && Number.isFinite(mapDriver?.lng);
  const mapRouteDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
  const mapRouteStops = stops.filter(stop => stop.assignedDriverId === mapRouteDriverId);
  const mapCenterStops = selectedStopId && mapStopHasCoordinates
    ? [mapStop]
    : mapRouteStops.filter(stop => Number.isFinite(stop.lat) && Number.isFinite(stop.lng));
  const mapCenter = (showAddStopModal || showDeliveryMap || showCandidateMap)
    && Number.isFinite(newStopForm.pickupLat) && Number.isFinite(newStopForm.pickupLng)
    ? { lat: newStopForm.pickupLat, lng: newStopForm.pickupLng }
    : currentLocationPoint
      ? currentLocationPoint
      : mapDriverIsLive && mapDriverHasCoordinates
        ? { lat: mapDriver.lat, lng: mapDriver.lng }
        : mapCenterStops.length > 0
        ? {
      lat: mapCenterStops.reduce((total, stop) => total + stop.lat, 0) / mapCenterStops.length,
      lng: mapCenterStops.reduce((total, stop) => total + stop.lng, 0) / mapCenterStops.length
    }
          : selectedMapRider && Number.isFinite(selectedMapRider.lat) && Number.isFinite(selectedMapRider.lng)
            ? { lat: selectedMapRider.lat, lng: selectedMapRider.lng }
            : { lat: startDepot.lat, lng: startDepot.lng };
  const selectDriverToTrack = driverId => {
    if (routeOriginWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(routeOriginWatchIdRef.current);
      routeOriginWatchIdRef.current = null;
    }
    setCurrentLocationPoint(null);
    setActiveDriverId(driverId);
  };
  const openRiderLiveTracking = (driverId, stopId) => {
    const requestedStop = stops.find(stop => stop.id === stopId);
    const stop = requestedStop || getRiderTrackingStop(stops, driverId);
    const selectedRiderId = driverId || getHistoryRiderId(stop);
    selectDriverToTrack(selectedRiderId || '');
    setSelectedStopId(stop?.id || null);
    setActiveAdminView('LIVE_TRACKING');
    setShowDeliveryTypePicker(false);
    setShowAddStopModal(false);
    setShowDeliveryMap(false);
    setShowCandidateMap(false);
    setMapExpanded(false);
    setMobileSidebarOpen(false);
  };
  const openStreetMapUrl = mapStop && !mapStopHasCoordinates
    ? openStreetMapSearchUrl(mapStop.address)
    : openStreetMapLocationUrl(mapCenter);
  const liveMapDrivers = useMemo(() => (
    currentUser?.role === 'ADMIN'
      ? [...driversList, ...marketplaceDrivers.filter(driver =>
        !driversList.some(ownedDriver => ownedDriver.id === driver.id)
      ).map(driver => ({
        ...driver,
        status: 'ACTIVE',
        routeStatus: 'IDLE',
        isAvailable: true,
        isTracking: true
      }))]
      : currentUser?.role === 'DRIVER' && currentUser
        ? [currentUser]
        : []
  ), [currentUser, driversList, marketplaceDrivers]);
  const mapDisplayDrivers = useMemo(() => {
    const driversById = new Map(liveMapDrivers.map(driver => [driver.id, driver]));
    for (const rider of dispatchMapRiders) {
      driversById.set(rider.id, { ...driversById.get(rider.id), ...rider });
    }
    if (showAddStopModal || showCandidateMap) {
      nearbyAvailableRiders.forEach((rider, index) => {
        const current = driversById.get(rider.id);
        if (current) {
          driversById.set(rider.id, {
            ...current,
            discoveryRank: index + 1,
            pickupDistanceKm: rider.distanceKm
          });
        }
      });
    }
    return [...driversById.values()];
  }, [dispatchMapRiders, liveMapDrivers, nearbyAvailableRiders, showAddStopModal, showCandidateMap]);
  const mapVisibleStops = useMemo(() => {
    if (!showAddStopModal && !showDeliveryMap && !showCandidateMap) return stops;
    return [
      ...stops,
      ...deliveryAddresses
        .filter(destination => destination.address.trim())
        .map((destination, index) => ({
          id: destination.id,
          name: destination.name || `New delivery ${index + 1}`,
          pickupAddress: newStopForm.pickupAddress,
          pickupLat: newStopForm.pickupLat,
          pickupLng: newStopForm.pickupLng,
          address: destination.address,
          lat: destination.lat,
          lng: destination.lng,
          status: 'DRAFT'
        }))
    ];
  }, [
    deliveryAddresses, newStopForm.pickupAddress,
    newStopForm.pickupLat, newStopForm.pickupLng,
    showAddStopModal, showDeliveryMap, showCandidateMap, stops
  ]);
  const dashboardMappedStops = stops.filter(stop =>
    Number.isFinite(stop.lat) && Number.isFinite(stop.lng)
  );
  const dashboardMappedDrivers = mapDisplayDrivers.filter(driver =>
    Number.isFinite(driver.lat)
    && Number.isFinite(driver.lng)
    && (driver.isPreviewFixture === true
      || (driver.locationUpdatedAt
        && ((driver.isTracking && clockNow - new Date(driver.locationUpdatedAt).getTime() < 90_000)
          || driver.assigned === true)))
    );
  const focusedLiveDriver = dashboardMappedDrivers.find(driver => driver.id === activeDriverId);
  const focusedDriverIsLive = Boolean(
    focusedLiveDriver?.isTracking
    && clockNow - new Date(focusedLiveDriver.locationUpdatedAt).getTime() < 90_000
  );
  const freshMapDrivers = dashboardMappedDrivers.filter(driver =>
    driver.isTracking && clockNow - new Date(driver.locationUpdatedAt).getTime() < 90_000
  );
  const mapCenterDrivers = freshMapDrivers.length ? freshMapDrivers : dashboardMappedDrivers;
  const dashboardMapCenter = focusedLiveDriver
    ? { lat: focusedLiveDriver.lat, lng: focusedLiveDriver.lng }
    : mapCenterDrivers.length
      ? {
        lat: mapCenterDrivers.reduce((total, driver) => total + driver.lat, 0) / mapCenterDrivers.length,
        lng: mapCenterDrivers.reduce((total, driver) => total + driver.lng, 0) / mapCenterDrivers.length
      }
      : dashboardMappedStops.length
        ? {
          lat: dashboardMappedStops.reduce((total, stop) => total + stop.lat, 0) / dashboardMappedStops.length,
          lng: dashboardMappedStops.reduce((total, stop) => total + stop.lng, 0) / dashboardMappedStops.length
        }
        : mapCenter;
  const saveOrganizationLogo = (orgName, email, logoData) => {
    const orgKey = orgName.trim().toLowerCase();
    const emailKey = email.trim().toLowerCase();
    if (!orgKey || !emailKey) return;
    setOrgLogoStore(previous => ({
      byOrg: { ...previous.byOrg, [orgKey]: logoData },
      byEmail: { ...previous.byEmail, [emailKey]: logoData }
    }));
  };

  const startLocalWalkthrough = role => {
    if (!IS_LOCAL_WALKTHROUGH) return;
    const previewUsers = [PREVIEW_ADMIN, ...PREVIEW_DRIVERS];
    setIsPreviewSession(true);
    setAuthError('');
    setUsers(previewUsers);
    setStops(createPreviewStops());
    setRouteDataReady(true);
    setActiveDriverId(PREVIEW_DRIVERS[0].id);
    setActiveAdminView('OVERVIEW');
    setShowPasswordHelp(false);
    setShowAddStopModal(false);
    setShowDeliveryMap(false);
    setShowCandidateMap(false);
    setDeliveryBookingStopId('');
    setDeliveryBookingStep('RIDE');
    setSelectedBookingRiderId('');
    setShowDeliveryTypePicker(false);
    setCurrentUser(role === 'ADMIN' ? PREVIEW_ADMIN : PREVIEW_DRIVERS[0]);
  };

  const handleOrganizationLogoChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file || currentUser?.role !== 'ADMIN') return;
    setLogoUploadError('');
    try {
      const logo = await resizeLogoImage(file);
      saveOrganizationLogo(currentUser.orgName, currentUser.email, logo);
    } catch (error) {
      setLogoUploadError(error.message);
    }
  };

  // --- AUTHENTICATION LOGIC ---
  const handleGoogleSignIn = async credential => {
    setAuthError('');
    if (IS_GITHUB_PAGES_DEMO) {
      setAuthError('Google sign-in requires the connected account service. Open the deployed app to continue.');
      return;
    }
    if (!credentialsReady) {
      setAuthError('Account security is still initializing. Please try again in a moment.');
      return;
    }

    try {
      const intent = authTab === 'REGISTER' ? 'REGISTER' : 'LOGIN';
      const prepareAdminRegistration = intent === 'REGISTER' && authRole === 'ADMIN';
      const result = await apiRequest('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({
          credential,
          intent: prepareAdminRegistration ? 'PREPARE_REGISTER' : intent,
          role: authRole,
          inviteToken: registerForm.inviteToken,
          remember: rememberLogin
        })
      });
      if (prepareAdminRegistration) {
        setPendingGoogleCredential(credential);
        setRegisterForm(previous => ({
          ...previous,
          name: result.profile.name,
          email: result.profile.email,
          password: ''
        }));
        setConfirmPassword('');
        setAuthError('');
        return;
      }

      const { user } = result;

      if (user.role === 'ADMIN') {
        setActiveAdminView('OVERVIEW');
        setShowDeliveryTypePicker(false);
      }
      if (user.role === 'DRIVER') {
        setShowDeliveryTypePicker(false);
        setActiveDriverId(user.id);
        setDriverApplicationForm(previous => ({
          ...previous,
          fullName: user.name || previous.fullName,
          phone: user.phone || previous.phone,
          vehicleType: registerForm.vehicleType || previous.vehicleType
        }));
      }
      prepareLiveLocationLoginNotice();
      setCurrentUser(user);
      cacheSessionUser(user);
      setAuthError('');
    } catch (error) {
      setAuthError(error.message);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (IS_GITHUB_PAGES_DEMO) {
      setAuthError('Sign-in requires the connected account service. Open the deployed app to sign in.');
      return;
    }
    if (!credentialsReady) {
      setAuthError('Account security is still initializing. Please try again in a moment.');
      return;
    }

    try {
      const { user } = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ ...loginForm, remember: rememberLogin })
      });
      if (user.role === 'ADMIN') {
        setActiveAdminView('OVERVIEW');
        setShowDeliveryTypePicker(false);
      }
      if (user.role === 'DRIVER') setShowDeliveryTypePicker(false);
      prepareLiveLocationLoginNotice();
      setCurrentUser(user);
      cacheSessionUser(user);
      setAuthError('');
      setLoginForm({ email: '', password: '' });
      if (user.role === 'DRIVER') setActiveDriverId(user.id);
    } catch (error) {
      setAuthError(error.message);
    }
  };

 const handleRegister = async (e) => {
  e.preventDefault();
  setAuthError('');

 if (IS_GITHUB_PAGES_DEMO) {
   setAuthError('Account registration requires the connected account service. Open the deployed app to register.');
   return;
 }

  if (pendingGoogleCredential) {
    if (!registerForm.orgName.trim()) {
      setAuthError('Enter your organization or fleet name before continuing.');
      return;
    }
    if (!credentialsReady) {
      setAuthError('Connecting to the account service. Please try again in a moment.');
      return;
    }
    try {
      const { user } = await apiRequest('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({
          credential: pendingGoogleCredential,
          intent: 'REGISTER',
          role: 'ADMIN',
          orgName: registerForm.orgName,
          remember: true
        })
      });
      setActiveAdminView('OVERVIEW');
      setShowDeliveryTypePicker(false);
      prepareLiveLocationLoginNotice();
      setCurrentUser(user);
      cacheSessionUser(user);
      setPendingGoogleCredential('');
      setAuthError('');
    } catch (error) {
      setAuthError(error.message);
    }
    return;
  }

  if (registerForm.password !== confirmPassword) {
    setAuthError('Passwords do not match. Please check and try again.');
    return;
  }

  if (!credentialsReady) {
    setAuthError('Connecting to the account service. Please try again in a moment.');
    return;
  }

    try {
      const endpoint = authRole === 'ADMIN'
        ? '/api/auth/register-admin'
        : authRole === 'PASSENGER'
          ? '/api/auth/register-passenger'
          : '/api/auth/register-driver';
      const registration = authRole === 'ADMIN'
        ? {
          name: registerForm.name,
          email: registerForm.email,
          password: registerForm.password,
          orgName: registerForm.orgName
        }
        : authRole === 'PASSENGER'
          ? {
            name: registerForm.name,
            email: registerForm.email,
            password: registerForm.password
          }
          : {
          name: registerForm.name,
          email: registerForm.email,
          password: registerForm.password,
          inviteToken: registerForm.inviteToken
        };
      const registrationResponse = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify(registration)
      });
      const { user } = registrationResponse;
      prepareLiveLocationLoginNotice();
      if (user.role === 'ADMIN') {
        setActiveAdminView('OVERVIEW');
        setShowDeliveryTypePicker(false);
        setCurrentUser(user);
      } else if (user.role === 'DRIVER') {
        setDriverApplicationForm(previous => ({
          ...previous,
          fullName: user.name || registerForm.name,
          phone: user.phone || previous.phone,
          vehicleType: registerForm.vehicleType || previous.vehicleType
        }));
        setCurrentUser(user);
      } else {
        setCurrentUser(user);
      }
      cacheSessionUser(user);
      setRegisterForm(previous => ({ ...previous, password: '' }));
      setConfirmPassword('');
      setAuthError('');
    } catch (error) {
      setAuthError(error.message);
    }
  };

  const handleDriverApplicationSubmit = async event => {
    event.preventDefault();
    if (!driverApplicationForm.dataNoticeAccepted || !driverApplicationForm.termsAccepted) {
      setDriverApplicationError('Please agree to both the driver data notice and Driver & Rider Terms to activate your account.');
      return;
    }
    setDriverApplicationSaving(true);
    setDriverApplicationError('');
    try {
      const application = {
        ...driverApplicationForm,
        driverPhoto: await readImageAsDataUrl(driverApplicationForm.driverPhoto, 'driver photo'),
        nextOfKinPhoto: await readImageAsDataUrl(driverApplicationForm.nextOfKinPhoto, 'next-of-kin photo'),
        termsVersion: DRIVER_TERMS_VERSION,
        dataNoticeVersion: DRIVER_DATA_NOTICE_VERSION
      };
      const { user } = await apiRequest('/api/users/me/driver-application', {
        method: 'PUT',
        body: JSON.stringify({
          application,
          vehicleType: driverApplicationForm.vehicleType
        })
      });
      setCurrentUser(user);
      setDriverApplicationForm(EMPTY_DRIVER_APPLICATION);
      setDriverApplicationDocumentDecisions({ terms: null, dataNotice: null });
      setPayoutNotice('');
    } catch (error) {
      setDriverApplicationError(error.message);
    } finally {
      setDriverApplicationSaving(false);
    }
  };

  const handlePayoutSubmit = async event => {
    event.preventDefault();
    setPayoutSaving(true);
    setPayoutError('');
    setPayoutNotice('');
    try {
      const { bankName } = await apiRequest('/api/users/me/payout', {
        method: 'PUT',
        body: JSON.stringify(payoutForm)
      });
      setPayoutForm(previous => ({ ...previous, bankName }));
      setPayoutNotice('Private payout details saved securely.');
    } catch (error) {
      setPayoutError(error.message);
    } finally {
      setPayoutSaving(false);
    }
  };

  const showPasswordRecoveryHelp = async (event) => {
    event.preventDefault();
    setPasswordHelpMessage('');
    if (IS_GITHUB_PAGES_DEMO || isPreviewSession) {
      setPasswordHelpMessage('Password recovery needs the live account service. Deploy and configure Termii to send recovery codes by email.');
      return;
    }
    try {
      const { message } = await apiRequest('/api/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email: passwordHelpEmail })
      });
      setPasswordResetCodeSent(true);
      setPasswordHelpMessage(message);
    } catch (error) {
      setPasswordHelpMessage(error.message);
    }
  };

  const handlePasswordReset = async (event) => {
    event.preventDefault();
    setPasswordHelpMessage('');
    if (resetPassword.length < 12) {
      setPasswordHelpMessage('Choose a password with at least 12 characters.');
      return;
    }
    if (resetPassword !== resetPasswordConfirm) {
      setPasswordHelpMessage('The passwords do not match.');
      return;
    }
    try {
      await apiRequest('/api/auth/password-reset/complete', {
        method: 'POST',
        body: JSON.stringify({
          token: activePasswordResetToken,
          code: activePasswordResetToken ? '' : passwordResetCode,
          password: resetPassword
        })
      });
      setPasswordResetComplete(true);
      setPasswordResetCode('');
      setResetPassword('');
      setResetPasswordConfirm('');
      setPasswordHelpMessage('Your password has been changed. You can now sign in.');
    } catch (error) {
      setPasswordHelpMessage(error.message);
    }
  };

  const handleLogout = async () => {
    if (isGpsActive) await toggleGpsBroadcast();
    if (!isPreviewSession) {
      try {
        await disableBrowserNotifications(apiRequest, currentUser?.id);
      } catch (error) {
        console.error('Could not remove the browser notification subscription during logout:', error);
      }
      try {
        await apiRequest('/api/auth/logout', { method: 'POST' });
      } catch (error) {
        console.error('Could not end the server session:', error);
      }
    }
    setCurrentUser(null);
    cacheSessionUser(null);
    setUsers([]);
    setDriverApplicationForm(EMPTY_DRIVER_APPLICATION);
    setPayoutForm({ bankName: '', bankAccountNumber: '' });
    setPayoutError('');
    setPayoutNotice('');
    setSupportThreads([]);
    setSupportThreadId('');
    setRouteDataReady(false);
    setIsPreviewSession(false);
    setAuthTab('LOGIN');
    setAuthRole('DRIVER');
    setLoginLocationNoticeDismissedFor('');
    setLoginLocationNoticeFeedback('');
    loginLocationNoticeHandledRef.current = '';
  };

  const prepareLiveLocationLoginNotice = () => {
    setLoginLocationNoticeDismissedFor('');
    setLoginLocationNoticeFeedback('');
    loginLocationNoticeHandledRef.current = '';
  };

  const enableLiveLocationNotifications = async () => {
    if (typeof window.Notification === 'undefined') {
      setLoginLocationNoticeFeedback('This browser does not support desktop notifications.');
      return;
    }

    if (window.Notification.permission === 'denied') {
      setLoginLocationNoticeFeedback('Notifications are blocked. Allow them in this site’s browser settings.');
      return;
    }

    try {
      const permission = window.Notification.permission === 'granted'
        ? 'granted'
        : await window.Notification.requestPermission();
      if (permission === 'granted') {
        showLiveLocationLoginNotification(currentUser.role);
        setLoginLocationNoticeFeedback('Browser notifications are enabled.');
      } else {
        setLoginLocationNoticeFeedback('Allow notifications in the browser prompt to receive login alerts.');
      }
    } catch (error) {
      console.error('Could not enable live-location notifications:', error);
      setLoginLocationNoticeFeedback(`Notifications could not be enabled: ${error.message}`);
    }
  };

  const sendSupportMessage = async (event) => {
    event.preventDefault();
    if (!currentUser || !['ADMIN', 'DRIVER'].includes(currentUser.role)) return;
    const trimmed = supportDraft.trim();
    if (!trimmed) {
      setSupportError('Type a question or issue before sending.');
      return;
    }

    setSupportBusy(true);
    setSupportError('');
    try {
      const { thread, reply } = await apiRequest('/api/super-admin/customer-care', {
        method: 'POST',
        body: JSON.stringify({
          action: 'chat',
          threadId: supportThreadId || activeSupportThread?.id || undefined,
          message: trimmed
        })
      });

      setSupportThreadId(thread.id);
      setSupportThreads(prev => {
        const next = prev.filter(item => item.id !== thread.id);
        return [thread, ...next];
      });
      setSupportDraft('');
      if (reply?.text) {
        setSupportError('');
      }
    } catch (error) {
      setSupportError(error.message);
    } finally {
      setSupportBusy(false);
    }
  };

  const activeSupportThread = supportThreads.find(thread => thread.id === supportThreadId) || supportThreads[0] || null;
  const unreadDispatchNotificationCount = dispatchNotifications.filter(notification => !notification.read_at).length;
  const hasMapRefreshWarning = currentUser?.role === 'ADMIN' && Boolean(dispatchMapError);

  const profileMenu = currentUser && (
    <div className="relative flex items-center space-x-2" ref={profileMenuRef}>
      <button
        type="button"
        onClick={() => setProfileMenuOpen(open => !open)}
        aria-haspopup="menu"
        aria-expanded={profileMenuOpen}
        aria-label={hasPendingDriverRoute || unreadDispatchNotificationCount || hasMapRefreshWarning
          ? `Open menu, ${unreadDispatchNotificationCount} unread dispatch notifications${hasMapRefreshWarning ? ', map refresh warning' : ''}`
          : 'Open menu'}
        title={unreadDispatchNotificationCount
          ? `${unreadDispatchNotificationCount} unread dispatch notifications`
          : hasMapRefreshWarning ? 'Map refresh warning'
          : hasPendingDriverRoute ? 'New route awaiting acceptance' : 'Menu'}
        className="profile-menu-trigger relative ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-violet-200 bg-white text-violet-900 shadow-sm transition-colors hover:bg-violet-50"
      >
        <span className="profile-menu-initials" aria-hidden="true">
          {String(currentUser.name || 'Admin').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}
        </span>
        {(hasPendingDriverRoute || unreadDispatchNotificationCount > 0 || hasMapRefreshWarning) && (
          <span className="profile-menu-notification-dot" aria-hidden="true" />
        )}
      </button>
     {profileMenuOpen && createPortal(
        <div
          className="profile-menu fixed right-2 top-16 z-[99999] flex max-h-[calc(100dvh-5rem)] w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto overscroll-contain touch-pan-y rounded-2xl border border-violet-200 bg-white p-2 shadow-xl sm:right-4 sm:top-20 sm:max-h-[calc(100dvh-6rem)]"
          aria-label="Profile menu"
        >
          <div className="border-b border-violet-100 px-3 py-2">
            <p className="truncate text-xs font-extrabold text-violet-950">{currentUser.name}</p>
            <p className="mt-0.5 text-[10px] font-semibold text-slate-500">
              {currentUser.role === 'ADMIN' ? 'Administrator' : 'Driver'}
            </p>
          </div>
          {hasPendingDriverRoute && (
            <div className="profile-menu-route-notice" role="status">
              <span className="flex items-start gap-2">
                <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <span className="block font-extrabold">New route assigned</span>
                  <span className="mt-0.5 block text-[10px]">
                    {driverRouteStopCount} stop{driverRouteStopCount === 1 ? '' : 's'} need your acceptance.
                  </span>
                </span>
              </span>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDriverRouteStatus(currentUser.id, 'ACCEPTED', driverRouteStopCount);
                  setProfileMenuOpen(false);
                }}
                className="profile-menu-accept-route flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Accept route</span>
              </button>
            </div>
          )}
          {hasMapRefreshWarning && (
            <div className="profile-menu-route-notice" role="status" aria-live="polite">
              <span className="flex items-start gap-2">
                <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <span className="block font-extrabold">Rider locations are delayed</span>
                  <span className="mt-0.5 block text-[10px]">Showing the last known positions until refresh succeeds.</span>
                </span>
              </span>
            </div>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setSupportChatOpen(true);
              setProfileMenuOpen(false);
            }}
            className="profile-menu-item"
          >
            <MessageSquare className="h-4 w-4" />
            <span>Customer Care chat</span>
          </button>
          {dispatchNotifications.length > 0 && (
            <section aria-label="Dispatch notifications" className="border-b border-violet-100 py-2">
              <div className="profile-menu-notification-heading">
                <p>Dispatch notifications</p>
                <button
                  type="button"
                  onClick={clearAllDispatchNotifications}
                  disabled={clearingAllDispatchNotifications || Boolean(clearingDispatchNotificationId)}
                  aria-label="Clear all dispatch notifications"
                  className="profile-menu-clear-notifications"
                >
                  {clearingAllDispatchNotifications ? 'Clearing…' : 'Clear all'}
                </button>
              </div>
              {dispatchNotificationError && (
                <p role="alert" className="profile-menu-notification-error">{dispatchNotificationError}</p>
              )}
              {dispatchNotifications.slice(0, 5).map(notification => (
                <div className="profile-menu-notification-row" key={notification.notification_id}>
                  <button
                    type="button"
                    onClick={() => openDispatchNotification(notification)}
                    aria-label={`Open ${String(notification.notification_type).replaceAll('_', ' ').toLowerCase()} notification`}
                    className={`profile-menu-notification-open ${notification.read_at ? 'is-read' : 'is-unread'}`}
                  >
                    <span className="block text-[10px] font-bold text-slate-800">
                      {String(notification.notification_type).replaceAll('_', ' ').toLowerCase()}
                    </span>
                    <span className="block text-[8px] text-slate-500">
                      {new Date(notification.created_at).toLocaleString()}
                      {!notification.read_at ? ' · tap to open' : ' · tap to view'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => clearDispatchNotification(notification)}
                    disabled={clearingAllDispatchNotifications || clearingDispatchNotificationId === notification.notification_id}
                    aria-label={`Clear ${String(notification.notification_type).replaceAll('_', ' ').toLowerCase()} notification`}
                    className="profile-menu-clear-notification"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </section>
          )}
          {currentUser.role === 'ADMIN' && (
            <>
              <label className="profile-menu-logo block cursor-pointer border-b border-violet-100 px-3 py-3 text-[10px] font-bold text-violet-950">
                <span className="block">Fleet logo</span>
                <span className="mt-1 block text-[9px] font-medium text-slate-500">Saved in this browser</span>
                <img
                  src={currentOrgLogo}
                  alt="Current fleet logo"
                  className="mt-2 h-10 w-16 rounded-lg border border-violet-100 bg-white object-contain p-1"
                />
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleOrganizationLogoChange}
                  className="mt-2 block w-full text-[9px] text-slate-500 file:mr-2 file:rounded-lg file:border-0 file:bg-violet-700 file:px-2 file:py-1.5 file:font-bold file:text-white"
                />
                {logoUploadError && <span role="alert" className="mt-1 block text-[9px] text-rose-700">{logoUploadError}</span>}
              </label>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setActiveAdminView('ROUTES');
                  setProfileMenuOpen(false);
                }}
                className="profile-menu-item"
              >
                <Truck className="h-4 w-4" />
                <span>Route planner</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setActiveAdminView('ANALYTICS');
                  setProfileMenuOpen(false);
                }}
                className="profile-menu-item"
              >
                <Users className="h-4 w-4" />
                <span>Fleet analytics</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setActiveAdminView('SETTINGS');
                  setProfileMenuOpen(false);
                }}
                className="profile-menu-item"
              >
                <User className="h-4 w-4" />
                <span>Profile settings</span>
              </button>
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="profile-menu-item profile-menu-logout"
 >
            <LogOut className="h-4 w-4" />
            <span>Log out</span>
          </button>
        </div>,
        document.body
      )}
    </div>
  );
  async function setDriverRouteStatus(driverId, routeStatus, routeStopCount) {
    if (isPreviewSession) {
      const updatedUser = users.find(user => user.id === driverId);
      if (!updatedUser) return;
      const update = { routeStatus, routeStopCount, routeUpdatedAt: new Date(clockNow).toISOString() };
      setUsers(prev => prev.map(item => item.id === driverId ? { ...item, ...update } : item));
      if (currentUser?.id === driverId) setCurrentUser(prev => prev ? { ...prev, ...update } : prev);
      return;
    }

    try {
      const { user, stops: updatedStops } = await apiRequest(`/api/users/${encodeURIComponent(driverId)}/route-status`, {
        method: 'PATCH',
        body: JSON.stringify({ routeStatus, routeStopCount })
      });
      setUsers(prev => prev.map(item => item.id === user.id ? user : item));
      if (currentUser?.id === user.id) setCurrentUser(user);
      if (Array.isArray(updatedStops)) {
        setStops(prev => prev.map(stop =>
          updatedStops.some(updatedStop => updatedStop.id === stop.id)
            ? updatedStops.find(updatedStop => updatedStop.id === stop.id)
            : stop
        ));
      }
    } catch (error) {
      console.error('Could not update the driver route status:', error);
      window.alert(`Route status could not be updated: ${error.message}`);
    }
  }

  const toggleRiderAvailability = async () => {
    if (currentUser?.role !== 'DRIVER') return;
    const isAvailable = !currentUser.isAvailable;
    setAvailabilitySaving(true);
    setAvailabilityError('');
    if (isPreviewSession) {
      const update = { isAvailable, availabilityUpdatedAt: new Date(clockNow).toISOString() };
      setCurrentUser(previous => previous ? { ...previous, ...update } : previous);
      setUsers(previous => previous.map(user => user.id === currentUser.id ? { ...user, ...update } : user));
      setAvailabilitySaving(false);
      return;
    }

    try {
      const { user } = await apiRequest('/api/users/me/availability', {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable })
      });
      setCurrentUser(user);
      setUsers(previous => previous.map(item => item.id === user.id ? user : item));
    } catch (error) {
      console.error('Could not update rider availability:', error);
      setAvailabilityError(`Availability could not be updated: ${error.message}`);
    } finally {
      setAvailabilitySaving(false);
    }
  };

  const saveDispatchProfile = async () => {
    setDispatchProfileSaving(true);
    setDispatchProfileError('');
    try {
      const { user } = await apiRequest('/api/users/me/dispatch-profile', {
        method: 'PATCH',
        body: JSON.stringify({
          maxPackageCount: dispatchProfileForm.maxPackageCount === ''
            ? null
            : Number(dispatchProfileForm.maxPackageCount),
          maxPackageWeightKg: dispatchProfileForm.maxPackageWeightKg === ''
            ? null
            : Number(dispatchProfileForm.maxPackageWeightKg),
          maxPackageSize: dispatchProfileForm.maxPackageSize || null,
          acceptsCrossBusinessBatches: dispatchProfileForm.acceptsCrossBusinessBatches
        })
      });
      setCurrentUser(user);
      setUsers(previous => previous.map(item => item.id === user.id ? user : item));
    } catch (error) {
      console.error('Could not save rider dispatch profile:', error);
      setDispatchProfileError(error.message);
    } finally {
      setDispatchProfileSaving(false);
    }
  };

  const updateBusinessBatchConsent = async enabled => {
    setBusinessBatchConsent(enabled);
    try {
      const result = await apiRequest('/api/dispatch/business-preferences', {
        method: 'PATCH',
        body: JSON.stringify({ allowsCrossBusinessBatch: enabled })
      });
      setBusinessBatchConsent(result.allowsCrossBusinessBatch === true);
    } catch (error) {
      console.error('Could not update cross-business batching consent:', error);
      setBusinessBatchConsent(!enabled);
      setDeliveryOfferError(`Cross-business batching preference was not saved: ${error.message}`);
    }
  };

  const updatePickupRadius = async radiusKm => {
    const previousRadiusKm = pickupRadiusKm;
    setPickupRadiusKm(radiusKm);
    try {
      const result = await apiRequest('/api/dispatch/business-preferences', {
        method: 'PATCH',
        body: JSON.stringify({ pickupRadiusKm: radiusKm })
      });
      setPickupRadiusKm([3, 5, 7, 10].includes(result.pickupRadiusKm)
        ? result.pickupRadiusKm
        : previousRadiusKm);
    } catch (error) {
      console.error('Could not update pickup radius:', error);
      setPickupRadiusKm(previousRadiusKm);
      setDeliveryOfferError(`Pickup radius was not saved: ${error.message}`);
    }
  };

  const deleteStop = (stop) => {
    if (!window.confirm(`Delete "${stop.name}" from the route? This cannot be undone.`)) return;
    setStops(prev => prev.filter(item => item.id !== stop.id));
    if (selectedStopId === stop.id) setSelectedStopId(null);
    if (podStop?.id === stop.id) setPodStop(null);
  };

  const focusStopOnMap = (stop) => {
    setSelectedStopId(stop.id);
    if (currentUser.role === 'DRIVER') setDriverRouteDetailStopId(stop.id);
    setMapExpanded(true);
  };

  const openAddStopModal = () => {
    setShowCandidateMap(false);
    setShowDeliveryMap(false);
    setMapExpanded(false);
    setShowSendReceiveModal(false);
    setIsDropLagSendFlow(false);
    const assignedDriverId = currentUser.role === 'DRIVER' ? currentUser.id : '';
    const pickupAddress = routeOriginAddress.trim();
    const pickupCoordinates = routeOriginCoordinates[currentUser.id]
      || (() => {
        const match = pickupAddress.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        return match ? { lat: Number(match[1]), lng: Number(match[2]) } : { lat: null, lng: null };
      })();
    setDeliveryOfferError('');
    setNewStopForm(prev => ({
      ...prev,
      requiredVehicleType: '',
      assignedDriverId,
      pickupAddress,
      pickupLat: pickupCoordinates.lat,
      pickupLng: pickupCoordinates.lng
    }));
    setShowAddStopModal(false);
    setShowDeliveryTypePicker(true);
  };

  const openDropLagSendFlow = () => {
    setShowCandidateMap(false);
    setShowDeliveryMap(false);
    setShowAddStopModal(false);
    setShowDeliveryTypePicker(false);
    setMapExpanded(false);
    setIsDropLagSendFlow(true);
    setDropLagDeliveryMode('SEND');
    setDeliveryBookingStep('RIDE');
    setDeliveryOfferError('');
    setPickupLocationError('');
    setNewStopForm(previous => ({
      ...previous,
      requiredVehicleType: '',
      assignedDriverId: ''
    }));
    setDeliveryAddresses([createDeliveryAddressDraft()]);
    setCancelRiderStage('');
    setCancelRiderReason('');
    setShowSendReceiveModal(true);
  };

  const startDropLagDelivery = mode => {
    const savedOrigin = routeOriginAddress.trim();
    const savedCoordinates = routeOriginCoordinates[currentUser.id]
      || (() => {
        const match = savedOrigin.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        return match ? { lat: Number(match[1]), lng: Number(match[2]) } : { lat: null, lng: null };
      })();
    const pickupAddress = mode === 'SEND' ? savedOrigin : '';
    const deliveryAddress = mode === 'RECEIVE' ? savedOrigin : '';
    const deliveryCoordinates = mode === 'RECEIVE' ? savedCoordinates : { lat: null, lng: null };

    setDropLagDeliveryMode(mode);
    setNewStopForm(previous => ({
      ...previous,
      requiredVehicleType: '',
      pickupAddress,
      pickupLat: mode === 'SEND' ? savedCoordinates.lat : null,
      pickupLng: mode === 'SEND' ? savedCoordinates.lng : null,
      address: deliveryAddress,
      lat: deliveryCoordinates.lat,
      lng: deliveryCoordinates.lng
    }));
    setDeliveryAddresses([{
      ...createDeliveryAddressDraft(),
      address: deliveryAddress,
      lat: deliveryCoordinates.lat,
      lng: deliveryCoordinates.lng
    }]);
    setDeliveryOfferError('');
    setPickupLocationError('');
    setShowSendReceiveModal(false);
    setShowAddStopModal(true);
  };

  const returnToAdminOverview = () => {
    setShowSendReceiveModal(false);
    setShowDeliveryTypePicker(false);
    setShowAddStopModal(false);
    setShowDeliveryMap(false);
    setShowCandidateMap(false);
    setMapExpanded(false);
    setIsDropLagSendFlow(false);
    setCancelRiderStage('');
    setCancelRiderReason('');
    setActiveAdminView('OVERVIEW');
  };

  const continueDropLagRoute = () => {
    const pickupAddress = newStopForm.pickupAddress.trim();
    if (!pickupAddress || deliveryAddresses.length === 0
      || deliveryAddresses.some(destination => !destination.address.trim())) {
      setDeliveryOfferError('Enter a pickup address and at least one delivery address.');
      return;
    }
    if (!Number.isFinite(newStopForm.pickupLat) || !Number.isFinite(newStopForm.pickupLng)
      || deliveryAddresses.some(destination =>
        !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng))) {
      setDeliveryOfferError('Choose each address from the suggestions so the courier can follow the route.');
      return;
    }
    setDeliveryOfferError('');
    setShowAddStopModal(false);
    setShowDeliveryTypePicker(true);
  };

  const continueDropLagRideSelection = () => {
    if (!newStopForm.requiredVehicleType) {
      setDeliveryOfferError('Choose a delivery type to continue.');
      return;
    }
    setDeliveryOfferError('');
    setShowDeliveryTypePicker(false);
    setShowDeliveryMap(true);
    setDeliveryBookingStep('PICKUP');
    setDeliveryBookingSheetExpanded(true);
    setMapExpanded(true);
  };

  const useCurrentLocationForPickup = async () => {
    setPickupLocationError('');
    if (!window.isSecureContext) {
      setPickupLocationError('Location access requires HTTPS. Open the secure app URL and try again.');
      return;
    }
    if (!navigator.geolocation) {
      setPickupLocationError('Location access is not supported by this browser.');
      return;
    }

    routeOriginLookupRef.current += 1;
    if (routeOriginWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(routeOriginWatchIdRef.current);
      routeOriginWatchIdRef.current = null;
    }
    setPickupLocationLoading(true);
    try {
      const getPosition = enableHighAccuracy => new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy,
          maximumAge: enableHighAccuracy ? 5000 : 60_000,
          timeout: enableHighAccuracy ? 10_000 : 20_000
        });
      });
      let position;
      try {
        position = await getPosition(true);
      } catch (highAccuracyError) {
        if (highAccuracyError?.code === 1) throw highAccuracyError;
        position = await getPosition(false);
      }
      const location = {
        lat: position.coords.latitude,
        lng: position.coords.longitude
      };
      if (isPreviewSession || IS_GITHUB_PAGES_DEMO) {
        const previewAddress = 'Current location (preview)';
        setCurrentLocationPoint(location);
        setNewStopForm(previous => ({
          ...previous,
          pickupAddress: previewAddress,
          pickupLat: location.lat,
          pickupLng: location.lng
        }));
        setRouteOrigins(previous => ({ ...previous, [currentUser.id]: previewAddress }));
        setRouteOriginCoordinates(previous => ({ ...previous, [currentUser.id]: location }));
        return;
      }
      const coordinatesLabel = `${location.lat.toFixed(6)}, ${location.lng.toFixed(6)}`;
      let address = coordinatesLabel;
      try {
        const params = new URLSearchParams({
          lat: String(location.lat),
          lon: String(location.lng)
        });
        const result = await apiRequest(`/api/geocode/reverse?${params}`);
        address = getAddressSuggestionLabel(result.features?.[0]) || coordinatesLabel;
      } catch (addressError) {
        console.warn('Could not reverse-geocode the pickup location:', addressError);
      }

      setCurrentLocationPoint(location);
      setNewStopForm(previous => ({
        ...previous,
        pickupAddress: address,
        pickupLat: location.lat,
        pickupLng: location.lng
      }));
      setRouteOrigins(previous => ({ ...previous, [currentUser.id]: address }));
      setRouteOriginCoordinates(previous => ({ ...previous, [currentUser.id]: location }));
    } catch (error) {
      console.error('Could not set the pickup to the current location:', error);
      setPickupLocationError(error.code === 1
        ? 'Location permission was denied. Allow location access in browser settings, then try again.'
        : error.code === 3
          ? 'Your location is taking too long to arrive. Move near a window or outdoors and try again.'
          : `Could not get your current location: ${error.message || 'Location is unavailable.'}`);
    } finally {
      setPickupLocationLoading(false);
    }
  };

  const updateDeliveryAddress = (id, address, location = null) => {
    const updatedAddresses = deliveryAddresses.map(destination =>
      destination.id === id
        ? {
          ...destination,
          address,
          lat: location?.lat ?? null,
          lng: location?.lng ?? null
        }
        : destination
    );
    setDeliveryAddresses(updatedAddresses);
    if (updatedAddresses[0]?.id === id) {
      setNewStopForm(previous => ({
        ...previous,
        address: updatedAddresses[0].address,
        lat: updatedAddresses[0].lat,
        lng: updatedAddresses[0].lng
      }));
    }
  };

  const updateDeliveryProfile = (id, field, value) => {
    setDeliveryAddresses(previous => previous.map(destination =>
      destination.id === id ? { ...destination, [field]: value } : destination
    ));
  };

  const addDeliveryAddress = () => {
    if (deliveryAddresses.length >= MAX_DELIVERY_ADDRESSES) return;
    const hasIncompleteAddress = deliveryAddresses.some(destination =>
      !destination.address.trim()
      || !Number.isFinite(destination.lat)
      || !Number.isFinite(destination.lng)
      || (!isDropLagSendFlow && !destination.receiverPhone.trim())
    );
    if (hasIncompleteAddress) {
      setDeliveryOfferError(isDropLagSendFlow
        ? 'Select the current delivery address before adding another stop.'
        : 'Complete the current delivery address and recipient phone before adding another stop.');
      return;
    }
    setDeliveryOfferError('');
    setDeliveryAddresses(previous => [...previous, createDeliveryAddressDraft()]);
  };

  const removeDeliveryAddress = id => {
    if (deliveryAddresses.length <= 1) return;
    setDeliveryAddresses(previous => previous.filter(destination => destination.id !== id));
  };

  const swapPickupAndFirstDestination = () => {
    const firstDestination = deliveryAddresses[0];
    if (!firstDestination) return;
    const pickup = {
      address: newStopForm.pickupAddress,
      lat: newStopForm.pickupLat,
      lng: newStopForm.pickupLng
    };
    setNewStopForm(previous => ({
      ...previous,
      pickupAddress: firstDestination.address,
      pickupLat: firstDestination.lat,
      pickupLng: firstDestination.lng
    }));
    updateDeliveryAddress(firstDestination.id, pickup.address, pickup);
    setRouteOrigins(previous => ({ ...previous, [currentUser.id]: firstDestination.address }));
    setRouteOriginCoordinates(previous => ({
      ...previous,
      [currentUser.id]: Number.isFinite(firstDestination.lat) && Number.isFinite(firstDestination.lng)
        ? { lat: firstDestination.lat, lng: firstDestination.lng }
        : null
    }));
  };

  const openManualDeliveryForm = () => {
    setDeliveryOfferError('');
    setShowDeliveryMap(false);
    setShowCandidateMap(false);
    setShowDeliveryTypePicker(false);
    setDeliveryAddresses(previous => {
      const currentProfilesAreComplete = previous.every(destination =>
        destination.address.trim()
        && Number.isFinite(destination.lat)
        && Number.isFinite(destination.lng)
      );
      return currentProfilesAreComplete && previous.length < MAX_DELIVERY_ADDRESSES
        ? [...previous, createDeliveryAddressDraft()]
        : previous;
    });
    setShowAddStopModal(true);
    setMapExpanded(false);
  };

  const selectDeliveryType = vehicleType => {
    setNewStopForm(previous => ({ ...previous, requiredVehicleType: vehicleType }));
    setDeliveryOfferError('');
    if (isDropLagSendFlow) return;
    setShowDeliveryMap(false);
    setMapExpanded(false);
    setShowDeliveryTypePicker(false);
    setShowAddStopModal(true);
  };

  const requestRidersForStop = async (
    stop,
    riderId = '',
    routeStopIds = null,
    searchGeneration = null
  ) => {
    let activeGeneration = searchGeneration;
    if (activeGeneration === null) {
      if (riderSearchRef.current.timerId !== null) {
        window.clearTimeout(riderSearchRef.current.timerId);
      }
      activeGeneration = riderSearchRef.current.generation + 1;
      riderSearchRef.current = {
        generation: activeGeneration,
        timerId: null,
        noRiderAlerted: false
      };
    }
    if (activeGeneration !== riderSearchRef.current.generation) return;

    setDeliveryBookingStopId(stop.id);
    if (isPreviewSession || IS_GITHUB_PAGES_DEMO) {
      const sampleRiders = driversList.filter(driver =>
        driver.isPreviewFixture && driver.isAvailable && driver.routeStatus === 'IDLE'
        && (!riderId || driver.id === riderId)
      );
      setDeliveryBookingStep(sampleRiders.length > 0 ? 'SEARCHING' : 'RIDERS');
      setDeliverySearchFeedback({
        stopId: stop.id,
        state: sampleRiders.length > 0 ? 'offered' : 'empty',
        message: sampleRiders.length > 0
          ? `Preview only: simulated an offer to ${sampleRiders.map(driver => driver.name).join(', ')}. No real driver was contacted.`
          : 'No sample riders are available for this preview search.'
      });
      return;
    }
    setDeliveryBookingStep('SEARCHING');
    setDeliverySearchFeedback({
      stopId: stop.id,
      state: 'searching',
      message: `Searching for nearby riders with capacity near ${stop.pickupAddress || 'the pickup'}…`
    });
    startRiderSearchSoundLoop();
    try {
      const requestBody = {
        ...(riderId ? { riderId } : {}),
        ...(routeOriginCoordinates[currentUser.id]
          ? { businessOrigin: routeOriginCoordinates[currentUser.id] }
          : {})
      };
      const offerResult = routeStopIds?.length > 1
        ? await apiRequest('/api/stops/route-offers', {
          method: 'POST',
          body: JSON.stringify({ stopIds: routeStopIds, ...requestBody })
        })
        : await apiRequest(`/api/stops/${encodeURIComponent(stop.id)}/offers`, {
          method: 'POST',
          body: JSON.stringify(requestBody)
        });
      if (activeGeneration !== riderSearchRef.current.generation) return;
      const { riderCount } = offerResult;
      if (riderCount === 0) {
        if (!riderSearchRef.current.noRiderAlerted) {
          riderSearchRef.current.noRiderAlerted = true;
          playRiderSearchCue('notFound');
        }
        const retryAt = Date.now() + RIDER_SEARCH_RETRY_DELAY_MS;
        setDeliverySearchFeedback({
          stopId: stop.id,
          state: 'waiting',
          retryAt,
          message: 'No eligible rider yet. We will automatically search again.'
        });
        riderSearchRef.current.timerId = window.setTimeout(() => {
          riderSearchRef.current.timerId = null;
          void requestRidersForStop(stop, riderId, routeStopIds, activeGeneration);
        }, RIDER_SEARCH_RETRY_DELAY_MS);
        return;
      }
      stopRiderSearchSound();
      setDeliverySearchFeedback({
        stopId: stop.id,
        state: 'offered',
        message: `Offer sent to ${riderCount} ${riderId ? 'selected' : 'nearby'} driver${riderCount === 1 ? '' : 's'}. The driver appears on the live map after accepting.`
      });
    } catch (error) {
      if (activeGeneration !== riderSearchRef.current.generation) return;
      stopRiderSearchSound();
      console.error('Could not send rider offers:', error);
      setDeliverySearchFeedback({ stopId: stop.id, state: 'error', message: `Driver search failed: ${error.message}` });
    }
  };

  const pauseRiderSearch = () => {
    stopRiderSearchSound();
    if (riderSearchRef.current.timerId !== null) {
      window.clearTimeout(riderSearchRef.current.timerId);
    }
    riderSearchRef.current = {
      generation: riderSearchRef.current.generation + 1,
      timerId: null,
      noRiderAlerted: false
    };
    setDeliverySearchFeedback({
      stopId: deliveryBookingStopId,
      state: 'paused',
      message: 'Rider search paused. You can resume it from the rider list.'
    });
    setDeliveryBookingStep('RIDERS');
  };

  const cancelDriverAssignment = async (stop, { confirmed = false } = {}) => {
    const assignedDriver = users.find(user => user.id === stop.assignedDriverId);
    const driverName = assignedDriver?.name || 'this rider';
    if (!confirmed && !window.confirm(`Remove ${driverName} from this delivery? The delivery will stay open so you can find another rider.`)) {
      return false;
    }
    setCancellingAssignmentId(stop.id);
    setAssignmentActionError('');
    try {
      const result = await apiRequest(`/api/stops/${encodeURIComponent(stop.id)}/assignment/cancel`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const refreshed = await apiRequest('/api/stops');
      setStops(refreshed.stops);
      setDeliveryOffers(previous => previous.filter(offer =>
        offer.stop?.id !== stop.id || offer.status !== 'ACCEPTED'
      ));
      if (result.routeSequenceWarning) setAssignmentActionError(result.routeSequenceWarning);
      setDeliverySearchFeedback({
        stopId: stop.id,
        state: 'empty',
        message: `${driverName} was removed. The delivery is still open; find another rider when ready.`
      });
      return true;
    } catch (error) {
      console.error('Could not remove the assigned rider:', error);
      setAssignmentActionError(error.message);
      return false;
    } finally {
      setCancellingAssignmentId('');
    }
  };

  const finishDropLagCancellation = async () => {
    if (!bookingStop || !cancelRiderReason || cancellingBookingRider) return;
    setCancellingBookingRider(true);
    setAssignmentActionError('');
    try {
      const cancelled = await cancelDriverAssignment(bookingStop, { confirmed: true });
      if (!cancelled) return;
      setDeliverySearchFeedback({
        stopId: bookingStop.id,
        state: 'empty',
        message: `The rider was removed. Reason: ${cancelRiderReason}. The delivery is still open so you can search again.`
      });
      setSelectedBookingRiderId('');
      setDeliveryBookingStep('SEARCHING');
      setCancelRiderStage('');
      setCancelRiderReason('');
    } finally {
      setCancellingBookingRider(false);
    }
  };

  const issueDeliveryVerificationCode = async stopId => {
    setVerificationCodeIssuingId(stopId);
    try {
      const result = isPreviewSession
        ? { issued: true, code: '1234' }
        : await apiRequest(`/api/stops/${encodeURIComponent(stopId)}/verification-code`, {
          method: 'POST',
          body: JSON.stringify({})
        });
      setDeliveryVerificationCodes(previous => ({
        ...previous,
        [stopId]: {
          issued: result.issued === true,
          code: result.code
        }
      }));
      return result;
    } finally {
      setVerificationCodeIssuingId('');
    }
  };

  const createDeliveryStop = async findRider => {
    const pickupAddress = newStopForm.pickupAddress.trim();
    const destinations = deliveryAddresses.map(destination => ({
      ...destination,
      address: destination.address.trim()
    }));
    if (!newStopForm.requiredVehicleType) {
      setDeliveryOfferError('Choose a delivery type before creating this stop.');
      return;
    }
    if (!pickupAddress || destinations.length === 0
      || destinations.length > MAX_DELIVERY_ADDRESSES
      || destinations.some(destination => !destination.address)) {
      setDeliveryOfferError('Enter a pickup address and complete every delivery address.');
      return;
    }
    if (destinations.some(destination => !destination.receiverPhone.trim())) {
      setDeliveryOfferError('Enter a recipient phone number for every delivery address so each recipient has a unique code to share.');
      return;
    }
    if (destinations.some(destination =>
      String(destination.receiverEmail || '').trim()
      && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(destination.receiverEmail || '').trim())
    )) {
      setDeliveryOfferError('Enter a valid recipient email address or leave it blank.');
      return;
    }
    if (findRider && (
      !Number.isFinite(newStopForm.pickupLat) || !Number.isFinite(newStopForm.pickupLng)
      || destinations.some(destination =>
        !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng))
    )) {
      setDeliveryOfferError('Select the pickup and every delivery address from the map suggestions to send accurate rider offers.');
      return;
    }
    const totalPackages = Math.max(1, Math.floor(Number(newStopForm.packages) || 1));
    const riderEarningsNgn = newStopForm.riderEarningsNgn === ''
      ? null
      : Number(newStopForm.riderEarningsNgn);
    const packageWeightKg = newStopForm.packageWeightKg === ''
      ? null
      : Number(newStopForm.packageWeightKg);
    if ((riderEarningsNgn !== null && (!Number.isFinite(riderEarningsNgn) || riderEarningsNgn < 0 || riderEarningsNgn > 1_000_000))
      || (packageWeightKg !== null && (!Number.isFinite(packageWeightKg) || packageWeightKg <= 0 || packageWeightKg > 500))) {
      setDeliveryOfferError('Enter a valid rider earning (up to NGN 1,000,000) and package weight (up to 500 kg).');
      return;
    }
    const deadlineTimestamp = newStopForm.deadlineAt
      ? new Date(newStopForm.deadlineAt).getTime()
      : null;
    if (deadlineTimestamp !== null
      && (!Number.isFinite(deadlineTimestamp) || deadlineTimestamp <= Date.now())) {
      setDeliveryOfferError('Choose a delivery deadline in the future.');
      return;
    }
    const deliveryDeadlineAt = deadlineTimestamp === null
      ? null
      : new Date(deadlineTimestamp).toISOString();

    const stopPayloads = destinations.map((destination, index) => ({
      id: destination.id,
      name: destination.name.trim() || destination.address,
      receiverPhone: destination.receiverPhone.trim(),
      receiverEmail: String(destination.receiverEmail || '').trim(),
      pickupAddress,
      pickupLat: newStopForm.pickupLat,
      pickupLng: newStopForm.pickupLng,
      address: destination.address,
      lat: destination.lat,
      lng: destination.lng,
      requiredVehicleType: newStopForm.requiredVehicleType,
      priority: newStopForm.priority,
      timeWindow: newStopForm.timeWindow,
      packages: index === 0 ? totalPackages : 0,
      packageDescription: newStopForm.packageDescription.trim(),
      packageWeightKg: index === 0 ? packageWeightKg : null,
      packageSize: newStopForm.packageSize,
      riderEarningsNgn: index === 0 ? riderEarningsNgn : null,
      deliveryDeadlineAt,
      status: 'PENDING',
      assignedDriverId: findRider ? '' : newStopForm.assignedDriverId,
      deliveryVerificationRequired: true,
      deliveryVerificationCodeLength: 4
    }));
    if (!findRider && !stopPayloads[0].assignedDriverId) {
      setDeliveryOfferError('Choose an existing route assignment or select “Save & Find Riders”.');
      return;
    }

    if (findRider) {
      setShowDeliveryMap(true);
      setShowAddStopModal(false);
      setShowCandidateMap(false);
      setMapExpanded(true);
      setDeliveryBookingStopId(stopPayloads[0].id);
      setDeliveryBookingStep('SEARCHING');
      setDeliveryBookingSheetExpanded(true);
    }
    setCreatingDelivery(true);
    setDeliveryOfferError('');
    setDeliverySearchFeedback(findRider
      ? {
        stopId: stopPayloads[0].id,
        state: 'searching',
        message: `Saving pickup and ${destinations.length} destination${destinations.length === 1 ? '' : 's'}, then searching nearby riders…`
      }
      : null);
    let savedStops;
    let savedUsers;
    try {
      if (isPreviewSession) {
        setStops(previous => [...previous, ...stopPayloads]);
        for (const stop of stopPayloads) {
          setDeliveryVerificationCodes(previous => ({
            ...previous,
            [stop.id]: { issued: true, code: '1234' }
          }));
        }
        if (findRider) {
          const sampleRiders = nearbyAvailableRiders.filter(rider =>
            !newStopForm.assignedDriverId || rider.id === newStopForm.assignedDriverId
          );
          setDeliveryBookingStep(sampleRiders.length > 0 ? 'SEARCHING' : 'RIDERS');
          setDeliverySearchFeedback({
            stopId: stopPayloads[0].id,
            state: sampleRiders.length > 0 ? 'offered' : 'empty',
            message: sampleRiders.length > 0
              ? `Preview only: simulated one rider offer for this ${destinations.length}-destination trip. No real driver was contacted.`
              : 'Delivery saved in this browser, but no sample riders were eligible.'
          });
        }
        setShowAddStopModal(false);
        if (!findRider) {
          setShowDeliveryMap(false);
          setMapExpanded(false);
        }
        return;
      }

      const newStopsById = new Map(stopPayloads.map(stop => [stop.id, stop]));
      const saved = await apiRequest('/api/stops', {
        method: 'PUT',
        body: JSON.stringify({
          stops: [
            ...stops.filter(stop => !newStopsById.has(stop.id)),
            ...newStopsById.values()
          ]
        })
      });
      savedStops = saved.stops;
      savedUsers = saved.users;
      setStops(savedStops);
      if (Array.isArray(savedUsers)) setUsers(savedUsers);
      for (const stop of stopPayloads) {
        await issueDeliveryVerificationCode(stop.id);
      }
      if (findRider) {
        await requestRidersForStop(
          stopPayloads[0],
          '',
          stopPayloads.map(stop => stop.id)
        );
      }
      if (!isDropLagSendFlow) {
        setNewStopForm({
          pickupAddress,
          pickupLat: newStopForm.pickupLat,
          pickupLng: newStopForm.pickupLng,
          address: '',
          lat: null,
          lng: null,
          assignedDriverId: '',
          requiredVehicleType: '',
          priority: 'NORMAL',
          timeWindow: '10:00 - 13:00',
          packages: 1,
          packageDescription: '',
          packageWeightKg: '',
          packageSize: '',
          riderEarningsNgn: '',
          deadlineAt: ''
        });
        setDeliveryAddresses([createDeliveryAddressDraft()]);
      }
      setShowAddStopModal(false);
      if (!findRider) {
        setShowDeliveryMap(false);
        setMapExpanded(false);
      }
    } catch (error) {
      console.error(savedStops
        ? 'Delivery saved, but code generation or rider offers could not be completed:'
        : 'Could not create the delivery:', error);
      if (savedStops) {
        const errorMessage = error.message.trim().replace(/\.+$/, '');
        const savedDeliveryError = findRider
          ? `Delivery saved, but recipient code generation or rider search could not be completed: ${errorMessage}. Retry from Unassigned Stops.`
          : `Delivery saved, but the recipient code could not be generated: ${errorMessage}. Retry from Unassigned Stops.`;
        setDeliveryOfferError(savedDeliveryError);
        setDeliverySearchFeedback({
          stopId: stopPayloads[0].id,
          state: 'error',
          message: savedDeliveryError
        });
        setDeliveryBookingStopId(stopPayloads[0].id);
        setDeliveryBookingStep('PICKUP');
        setStops(savedStops);
        if (Array.isArray(savedUsers)) setUsers(savedUsers);
        setShowAddStopModal(false);
      } else {
        setDeliveryOfferError(error.message);
      }
    } finally {
      setCreatingDelivery(false);
    }
  };

  const respondToDeliveryOffer = async (offer, action) => {
    setRespondingOfferId(offer.id);
    setDeliveryOfferError('');
    try {
      const result = await apiRequest(`/api/delivery-offers/${encodeURIComponent(offer.id)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setDeliveryOffers(previous => previous.filter(item => item.id !== offer.id));
      if (action === 'accept') {
        const acceptedStops = Array.isArray(result.stops) && result.stops.length
          ? result.stops
          : [result.stop];
        setStops(previous => {
          const byId = new Map(acceptedStops.map(stop => [stop.id, stop]));
          const existingIds = new Set(previous.map(stop => stop.id));
          return [
            ...previous.map(stop => byId.has(stop.id) ? { ...stop, ...byId.get(stop.id) } : stop),
            ...acceptedStops.filter(stop => !existingIds.has(stop.id))
          ];
        });
        setUsers(previous => previous.map(user =>
          user.id === result.rider.id ? { ...user, ...result.rider } : user
        ));
        setCurrentUser(result.rider);
        setActiveDriverId(result.rider.id);
        if (result.routeSequenceWarning) {
          setDeliveryOfferError(`Delivery accepted. ${result.routeSequenceWarning}`);
        }
        setDeliverySearchFeedback({
          stopId: acceptedStops[0].id,
          state: 'accepted',
          message: `${result.rider.name} accepted the delivery. Their live approach to pickup is now shown on the map while location sharing is active.`
        });
      }
    } catch (error) {
      console.error(`Could not ${action} delivery offer:`, error);
      setDeliveryOfferError(error.message);
    } finally {
      setRespondingOfferId('');
    }
  };

  const confirmDeliveryPickup = async stop => {
    try {
      if (isPreviewSession) {
        const pickedUpAt = new Date().toISOString();
        setStops(previous => previous.map(item => item.id === stop.id ? {
          ...item,
          status: 'IN_PROGRESS',
          dispatchStatus: 'HEADING_TO_DESTINATION',
          pickedUpAt
        } : item));
        return;
      }
      const { stop: updatedStop } = await apiRequest(`/api/stops/${encodeURIComponent(stop.id)}/pickup`, {
        method: 'PATCH',
        body: JSON.stringify({})
      });
      setStops(previous => previous.map(item => item.id === updatedStop.id ? updatedStop : item));
    } catch (error) {
      console.error('Could not confirm delivery pickup:', error);
      setDeliveryOfferError(error.message);
    }
  };

  // --- "CLOSEST TO FARTHEST" ROUTE OPTIMIZATION ENGINE ---
  const optimizeClosestToFarthest = async () => {
    const targetDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
    if (!targetDriverId || routeSequenceSaving || isPreviewSession) return;
    setRouteSequenceSaving(true);
    setRouteSequenceSummary(null);
    setDeliveryOfferError('');
    try {
      const result = await apiRequest(
        `/api/stops/route-sequence/${encodeURIComponent(targetDriverId)}`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      const orderedStops = Array.isArray(result.stops) ? result.stops : [];
      const updatesById = new Map(orderedStops.map(stop => [stop.id, stop]));
      setStops(previous => previous.map(stop =>
        updatesById.has(stop.id) ? { ...stop, ...updatesById.get(stop.id) } : stop
      ));
      setRouteSequenceSummary({
        planId: result.routePlanId,
        distanceKm: result.totalDistanceKm,
        durationMinutes: result.totalDurationMinutes,
        updatedAt: result.updatedAt
      });
      setShowStopDistances(true);
      if (orderedStops[0]) focusStopOnMap(orderedStops[0]);
    } catch (error) {
      console.error('Could not calculate the road-based closest-to-farthest route:', error);
      setDeliveryOfferError(`Closest-to-farthest route was not changed: ${error.message}`);
    } finally {
      setRouteSequenceSaving(false);
    }
  };

  const moveStop = (stopId, direction) => {
    const targetDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
    setStops(prevStops => {
      const driverStops = prevStops
        .filter(stop => stop.assignedDriverId === targetDriverId)
        .map((stop, index) => ({ stop, index }))
        .sort((left, right) =>
          (left.stop.routeOrder ?? left.stop.routeSequence ?? Number.MAX_SAFE_INTEGER)
            - (right.stop.routeOrder ?? right.stop.routeSequence ?? Number.MAX_SAFE_INTEGER)
          || left.index - right.index
        );
      const currentIndex = driverStops.findIndex(entry => entry.stop.id === stopId);
      const nextIndex = currentIndex + direction;
      if (currentIndex < 0 || nextIndex < 0 || nextIndex >= driverStops.length) return prevStops;

      const nextStops = [...prevStops];
      const driverStopIndices = driverStops.map(entry => entry.index);
      const currentStopIndex = driverStopIndices[currentIndex];
      const nextStopIndex = driverStopIndices[nextIndex];
      [nextStops[currentStopIndex], nextStops[nextStopIndex]] = [nextStops[nextStopIndex], nextStops[currentStopIndex]];
      driverStopIndices.forEach((stopIndex, orderIndex) => {
        nextStops[stopIndex] = { ...nextStops[stopIndex], routeOrder: orderIndex + 1 };
      });
      return nextStops;
    });
  };

  // --- LIVE GPS TRACKING SYSTEM ---
  const toggleGpsBroadcast = () => {
    if (isGpsActive) {
      gpsSessionRef.current += 1;
      setRiderLiveLocationPreference(currentUser?.id, false);
      setGpsErrorMessage('');
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (locationHeartbeatRef.current !== null) {
        window.clearInterval(locationHeartbeatRef.current);
        locationHeartbeatRef.current = null;
      }
      if (locationRetryTimeoutRef.current !== null) {
        window.clearTimeout(locationRetryTimeoutRef.current);
        locationRetryTimeoutRef.current = null;
      }
      setIsGpsActive(false);
      setGpsStatus('Not sharing');
      gpsPositionRef.current = null;
      setGpsPos(null);
      setGpsSpeed(0);
      if (currentUser) {
        setCurrentUser(prev => prev ? {
          ...prev,
          isTracking: false,
          locationUpdatedAt: null,
          lat: null,
          lng: null,
          speed: 0
        } : prev);
        setUsers(prev => prev.map(user => user.id === currentUser.id
          ? { ...user, isTracking: false, locationUpdatedAt: null, lat: null, lng: null, speed: 0 }
          : user));
        if (!isPreviewSession) {
          return apiRequest('/api/users/me/location', {
            method: 'PATCH',
            body: JSON.stringify({ isTracking: false })
          }).catch(error => {
            console.error('Could not stop sharing the live location:', error);
            setAuthError(`Location sharing could not be stopped on the server: ${error.message}`);
          });
        }
      }
      return Promise.resolve();
    } else {
      if (isPreviewSession) {
        setGpsStatus('Preview only');
        setGpsErrorMessage('This preview cannot share live location. Sign in with an active rider account to use GPS sharing.');
        return;
      }
      if (!window.isSecureContext) {
        setGpsStatus('HTTPS required for location');
        setGpsErrorMessage('Live location needs a secure HTTPS connection. Open the app using its secure URL and try again.');
        return;
      }
      if (!navigator.geolocation) {
        setGpsStatus('Location unavailable');
        setGpsErrorMessage('This browser does not support location access. Try an up-to-date browser on your device.');
        return;
      }

      setIsGpsActive(true);
      const gpsSession = ++gpsSessionRef.current;
      setRiderLiveLocationPreference(currentUser?.id, true);
      setGpsStatus('Waiting for GPS signal');
      setGpsErrorMessage('');
      gpsPositionRef.current = null;
      setGpsPos(null);
      lastLocationSyncRef.current = 0;
      const publishLocation = position => {
        if (!position || !currentUser || isPreviewSession) return Promise.resolve();
        const location = {
          lat: position.lat,
          lng: position.lng,
          speed: position.speed,
          heading: position.heading,
          isTracking: true
        };
        const locationUpdatedAt = new Date().toISOString();
        setGpsStatus('Sharing live location');
        setGpsErrorMessage('');
        setGpsPos({ lat: location.lat, lng: location.lng });
        setGpsSpeed(location.speed);
        setCurrentUser(prev => prev ? { ...prev, ...location, locationUpdatedAt } : prev);
        setUsers(prev => prev.map(user => user.id === currentUser.id
          ? { ...user, ...location, locationUpdatedAt }
          : user));
        lastLocationSyncRef.current = Date.now();
        return apiRequest('/api/users/me/location', {
          method: 'PATCH',
          body: JSON.stringify(location)
        }).catch(error => {
          console.error('Could not share the driver location with dispatch:', error);
          setGpsStatus('Location sync retrying');
          setGpsErrorMessage(`Live location could not be synchronized: ${error.message}. The app will retry automatically.`);
          setAuthError(`Live location could not be synchronized: ${error.message}`);
        });
      };
      let usingLowAccuracyFallback = false;
      let retryDelay = 5_000;
      const handlePosition = pos => {
        if (gpsSessionRef.current !== gpsSession) return;
        if (locationRetryTimeoutRef.current !== null) {
          window.clearTimeout(locationRetryTimeoutRef.current);
          locationRetryTimeoutRef.current = null;
        }
        retryDelay = 5_000;
        const { latitude, longitude, speed, heading } = pos.coords;
        const position = {
          lat: latitude,
          lng: longitude,
          speed: speed === null ? 0 : Math.min(300, Math.max(0, Math.round(speed * 3.6))),
          heading: Number.isFinite(heading) && heading >= 0 && heading < 360 ? heading : null
        };
        gpsPositionRef.current = position;
        if (Date.now() - lastLocationSyncRef.current >= 5000) {
          publishLocation(position);
        } else {
          setGpsPos({ lat: position.lat, lng: position.lng });
          setGpsSpeed(position.speed);
        }
        if (locationHeartbeatRef.current === null) {
          locationHeartbeatRef.current = window.setInterval(() => {
            if (gpsPositionRef.current) publishLocation(gpsPositionRef.current);
          }, 15_000);
        }
      };
      const scheduleLowAccuracyRetry = () => {
        if (locationRetryTimeoutRef.current !== null) {
          window.clearTimeout(locationRetryTimeoutRef.current);
        }
        locationRetryTimeoutRef.current = window.setTimeout(() => {
          locationRetryTimeoutRef.current = null;
          if (gpsSessionRef.current !== gpsSession) return;
          try {
            startLocationWatch(false);
          } catch (error) {
            console.error('Could not restart rider location tracking:', error);
            setGpsStatus('Location unavailable');
            setGpsErrorMessage('Could not restart location tracking. Check your device location settings and try again.');
            setRiderLiveLocationPreference(currentUser?.id, false);
            setIsGpsActive(false);
          }
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60_000);
      };
      const startLocationWatch = enableHighAccuracy => {
        usingLowAccuracyFallback = !enableHighAccuracy;
        watchIdRef.current = navigator.geolocation.watchPosition(
          handlePosition,
          err => {
            if (gpsSessionRef.current !== gpsSession) return;
            console.error('GPS tracking error:', err);
            const locationFailure = getGeolocationFailure(err);
            if (locationFailure.retryable && !usingLowAccuracyFallback) {
              if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
                watchIdRef.current = null;
              }
              gpsPositionRef.current = null;
              setGpsPos(null);
              setGpsSpeed(0);
              if (locationHeartbeatRef.current !== null) {
                window.clearInterval(locationHeartbeatRef.current);
                locationHeartbeatRef.current = null;
              }
              setGpsStatus('Trying network location');
              setGpsErrorMessage('GPS is unavailable. Trying your phone’s lower-power location service.');
              try {
                startLocationWatch(false);
              } catch (fallbackError) {
                console.error('Could not start lower-power location tracking:', fallbackError);
                setRiderLiveLocationPreference(currentUser?.id, false);
                setIsGpsActive(false);
                setGpsStatus('Location unavailable');
                setGpsErrorMessage('Could not start location tracking. Check your device location settings and try again.');
              }
              return;
            }

            setGpsStatus(locationFailure.status);
            setGpsErrorMessage(locationFailure.message);
            gpsPositionRef.current = null;
            setGpsPos(null);
            setGpsSpeed(0);
            if (locationHeartbeatRef.current !== null) {
              window.clearInterval(locationHeartbeatRef.current);
              locationHeartbeatRef.current = null;
            }
            if (watchIdRef.current !== null) {
              navigator.geolocation.clearWatch(watchIdRef.current);
              watchIdRef.current = null;
            }
            setCurrentUser(prev => prev ? {
              ...prev,
              isTracking: false,
              locationUpdatedAt: null,
              lat: null,
              lng: null,
              speed: 0
            } : prev);
            setUsers(prev => prev.map(user => user.id === currentUser?.id
              ? { ...user, isTracking: false, locationUpdatedAt: null, lat: null, lng: null, speed: 0 }
              : user));
            if (currentUser && !isPreviewSession) {
              apiRequest('/api/users/me/location', {
                method: 'PATCH',
                body: JSON.stringify({ isTracking: false })
              }).catch(error => console.error('Could not clear the driver live-location status:', error));
            }
            if (locationFailure.retryable) {
              setGpsStatus(locationFailure.status);
              setGpsErrorMessage(`${locationFailure.message} The app will keep retrying while this page stays open.`);
              scheduleLowAccuracyRetry();
              return;
            }

            setRiderLiveLocationPreference(currentUser?.id, false);
            setIsGpsActive(false);
          },
          {
            enableHighAccuracy,
            timeout: enableHighAccuracy ? 20_000 : 30_000,
            maximumAge: enableHighAccuracy ? 5_000 : 15_000
          }
        );
      };
      const getInitialPosition = enableHighAccuracy => new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy,
          timeout: enableHighAccuracy ? 15_000 : 25_000,
          maximumAge: enableHighAccuracy ? 5_000 : 60_000
        });
      });
      getInitialPosition(true)
        .catch(error => {
          if (error?.code === 1) throw error;
          setGpsStatus('Trying network location');
          setGpsErrorMessage('GPS is unavailable. Trying your phone’s lower-power location service.');
          return getInitialPosition(false);
        })
        .then(initialPosition => {
          if (gpsSessionRef.current !== gpsSession) return;
          handlePosition(initialPosition);
          startLocationWatch(initialPosition.coords.accuracy > 100 ? false : true);
        })
        .catch(error => {
          if (gpsSessionRef.current !== gpsSession) return;
          console.error('Could not start rider GPS tracking:', error);
          const locationFailure = getGeolocationFailure(error);
          setGpsStatus(locationFailure.status);
          gpsPositionRef.current = null;
          setGpsPos(null);
          setGpsSpeed(0);
          if (locationFailure.retryable) {
            setGpsErrorMessage(`${locationFailure.message} The app will keep retrying while this page stays open.`);
            try {
              startLocationWatch(false);
            } catch (watchError) {
              console.error('Could not start rider location retries:', watchError);
              setGpsErrorMessage('Could not start location tracking. Check your device location settings and try again.');
              setRiderLiveLocationPreference(currentUser?.id, false);
              setIsGpsActive(false);
            }
            return;
          }
          setGpsErrorMessage(locationFailure.message);
          setRiderLiveLocationPreference(currentUser?.id, false);
          setIsGpsActive(false);
        });
    }

  };

  toggleGpsBroadcastRef.current = toggleGpsBroadcast;

  useEffect(() => {
    let optedIn = false;
    if (currentUser?.id) {
      try {
        optedIn = localStorage.getItem(
          `${RIDER_LIVE_LOCATION_KEY_PREFIX}${currentUser.id}`
        ) === 'true';
      } catch (error) {
        console.warn('Could not read the rider live-location preference:', error);
      }
    }
    if (!shouldResumeRiderLocation({
      role: currentUser?.role,
      riderId: currentUser?.id,
      isPreviewSession,
      isGpsActive,
      hasOptedIn: optedIn,
      attemptedRiderId: gpsResumeAttemptedForRef.current
    })) return;
    gpsResumeAttemptedForRef.current = currentUser.id;
    toggleGpsBroadcastRef.current?.();
  }, [currentUser?.id, currentUser?.role, isGpsActive, isPreviewSession]);

  // --- EXTERNAL NAVIGATION ---
  const getNavigationOrigin = () => {
    const targetDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
    const driverObj = users.find(user => user.id === targetDriverId);
    if (currentUser?.role === 'DRIVER') {
      if (isGpsActive && gpsPos) return `${gpsPos.lat},${gpsPos.lng}`;
      if (driverObj && typeof driverObj.lat === 'number' && typeof driverObj.lng === 'number') {
        return `${driverObj.lat},${driverObj.lng}`;
      }
      return '';
    }

    const savedCoordinates = currentUser ? routeOriginCoordinates[currentUser.id] : null;
    if (savedCoordinates && Number.isFinite(savedCoordinates.lat) && Number.isFinite(savedCoordinates.lng)) {
      return `${savedCoordinates.lat},${savedCoordinates.lng}`;
    }
    if (routeOriginAddress.trim()) return routeOriginAddress.trim();

    if (driverObj && typeof driverObj.lat === 'number' && typeof driverObj.lng === 'number') {
      return `${driverObj.lat},${driverObj.lng}`;
    }

    return `${startDepot.lat},${startDepot.lng}`;
  };

  useEffect(() => {
    localStorage.setItem('lagos_circuit_route_origins', JSON.stringify(routeOrigins));
  }, [routeOrigins]);

  useEffect(() => {
    localStorage.setItem('lagos_circuit_route_origin_coordinates', JSON.stringify(routeOriginCoordinates));
  }, [routeOriginCoordinates]);

  const updateRouteOriginAddress = (address) => {
    if (!currentUser) return;
    routeOriginLookupRef.current += 1;
    if (routeOriginWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(routeOriginWatchIdRef.current);
      routeOriginWatchIdRef.current = null;
    }
    setCurrentLocationPoint(null);
    setRouteOrigins(prev => ({ ...prev, [currentUser.id]: address }));
    setRouteOriginCoordinates(prev => {
      if (!prev[currentUser.id]) return prev;
      const next = { ...prev };
      delete next[currentUser.id];
      return next;
    });
  };

  const setRouteOriginToCurrentLocation = () => {
    if (!window.isSecureContext) {
      alert('Location pinning requires HTTPS. Open the secure app URL and try again.');
      return;
    }
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }

    if (routeOriginWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(routeOriginWatchIdRef.current);
    }
    lastRouteOriginGeocodeRef.current = 0;
    const userId = currentUser?.id;
    if (!userId) return;
    let hasReceivedPosition = false;
    let hasResolvedAddress = false;
    const applyPosition = position => {
      hasReceivedPosition = true;
      const location = { lat: position.coords.latitude, lng: position.coords.longitude };
      const coordinatesLabel = `${location.lat.toFixed(6)}, ${location.lng.toFixed(6)}`;
      setRouteOriginCoordinates(prev => ({ ...prev, [userId]: location }));
      setCurrentLocationPoint(location);
      setRouteOrigins(prev => ({ ...prev, [userId]: coordinatesLabel }));

      const now = Date.now();
      if (now - lastRouteOriginGeocodeRef.current < 30_000) return;
      lastRouteOriginGeocodeRef.current = now;
      if (isPreviewSession) {
        setRouteOrigins(prev => ({ ...prev, [userId]: 'Current location (preview)' }));
        return;
      }
      const lookupId = ++routeOriginLookupRef.current;
      setRouteOrigins(prev => ({ ...prev, [userId]: 'Finding address...' }));

      const params = new URLSearchParams({ lat: String(location.lat), lon: String(location.lng) });
      apiRequest(`/api/geocode/reverse?${params}`)
        .then(data => {
          const address = getAddressSuggestionLabel(data.features?.[0]);
          if (!address) throw new Error('No address was found for the current coordinates.');
          if (routeOriginLookupRef.current === lookupId) {
            hasResolvedAddress = true;
            setRouteOrigins(prev => ({ ...prev, [userId]: address }));
          }
        })
        .catch(error => {
          if (routeOriginLookupRef.current !== lookupId) return;
          console.warn('Unable to find an address for the pinned location:', error);
          if (!hasResolvedAddress) {
            setRouteOrigins(prev => ({ ...prev, [userId]: coordinatesLabel }));
          }
        });
    };
    const getPosition = enableHighAccuracy => new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy,
        maximumAge: enableHighAccuracy ? 5000 : 60_000,
        timeout: enableHighAccuracy ? 10_000 : 20_000
      });
    });
    getPosition(true)
      .catch(error => {
        if (error?.code === 1) throw error;
        return getPosition(false);
      })
      .then(applyPosition)
      .catch(error => {
        console.error('Unable to pin current location:', error);
        if (!hasReceivedPosition) {
          const message = error?.code === 1
            ? 'Location permission was denied. Allow location access in browser settings, then try again.'
            : error?.code === 3
              ? 'Your location is taking too long to arrive. Move near a window or outdoors and try again.'
              : 'Could not get your current location. Check Location Services and try again.';
          alert(message);
        }
      });
  };

  const getStopDestination = (stop) => {
    if (typeof stop?.lat === 'number' && typeof stop?.lng === 'number') {
      return `${stop.lat},${stop.lng}`;
    }

    if (stop?.address) {
      return stop.address;
    }

    return stop?.name || 'delivery location';
  };

  const getNextNavigationDestination = stop => {
    const status = String(stop?.dispatchStatus || stop?.status || '').toUpperCase();
    const headingToPickup = [
      'RIDER_ASSIGNED',
      'RIDER_ACCEPTED',
      'HEADING_TO_PICKUP',
      'ARRIVED_AT_PICKUP'
    ].includes(status);
    if (!headingToPickup) return getStopDestination(stop);
    if (typeof stop?.pickupLat === 'number' && typeof stop?.pickupLng === 'number') {
      return `${stop.pickupLat},${stop.pickupLng}`;
    }
    return stop?.pickupAddress || stop?.pickupLocation || getStopDestination(stop);
  };

  const launchSingleStopMapNav = (stop, e) => {
    if (e) e.stopPropagation();
    const origin = getNavigationOrigin();
    const destination = getNextNavigationDestination(stop);
    window.open(googleMapsDirectionsUrl({ origin, destination }), '_blank', 'noopener,noreferrer');
  };

  const launchMultiStopMapNav = () => {
    if (activeDriverStops.length === 0) return;

    const origin = getNavigationOrigin();
    const routeStops = activeDriverStops.slice(0, 10);
    window.open(
      googleMapsDirectionsUrl({
        origin,
        destination: getStopDestination(routeStops.at(-1)),
        waypoints: routeStops.slice(0, -1).map(getStopDestination)
      }),
      '_blank',
      'noopener,noreferrer'
    );
  };

  // --- SIGNATURE POD HANDLERS ---
  const getCanvasPoint = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const clientX = event.touches?.[0]?.clientX ?? event.clientX;
    const clientY = event.touches?.[0]?.clientY ?? event.clientY;

    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height)
    };
  };

  const startDrawing = (e) => {
    setIsSigning(true);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const point = getCanvasPoint(e);
    if (!point) return;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
  };

  const draw = (e) => {
    if (!isSigning) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const point = getCanvasPoint(e);
    if (!point) return;
    ctx.lineTo(point.x, point.y);
    ctx.strokeStyle = podIsDarkMode ? '#ffffff' : '#312c51';
    ctx.lineWidth = 3;
    ctx.stroke();
    setSignatureCaptured(true);
  };

  const stopDrawing = () => setIsSigning(false);

  const handleCustomerPhoto = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhotoError('');

    if (!file.type.startsWith('image/')) {
      setPhotoError('Choose an image file from the camera or gallery.');
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => setPhotoError('The selected photo could not be read. Please try again.');
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => setPhotoError('The selected photo could not be opened. Please try another image.');
      image.onload = () => {
        const maxDimension = 1200;
        const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const context = canvas.getContext('2d');
        if (!context) {
          setPhotoError('Photo processing is unavailable in this browser.');
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        setCustomerPhoto(canvas.toDataURL('image/jpeg', 0.75));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const confirmPODDelivery = async () => {
    if (!podStop) return;
    if (!customerName.trim()) {
      setPodError('Enter the name of the person receiving the delivery.');
      return;
    }
    if (podStop.deliveryVerificationRequired
      && !(podDeliveryCodeLength
        ? /^\d{4}$/.test(deliveryCodeInput.trim())
        : /^(?:\d{4}|\d{6})$/.test(deliveryCodeInput.trim()))) {
      setPodError(podDeliveryCodeLength
        ? 'Enter the four-digit recipient delivery code.'
        : 'Enter the four-digit code or a six-digit code for an older delivery.');
      return;
    }
    if (isPreviewSession && podStop.deliveryVerificationRequired
      && deliveryVerificationCodes[podStop.id]?.code !== deliveryCodeInput.trim()) {
      setPodError('The recipient delivery code is incorrect.');
      return;
    }
    if (!signatureCaptured) {
      setPodError('Please capture the customer’s signature before confirming delivery.');
      return;
    }

    const signatureData = canvasRef.current ? canvasRef.current.toDataURL('image/png') : '';
    const deliveryPayload = {
      status: 'DELIVERED',
      dispatchStatus: 'DELIVERED',
      driverNotes,
      customerName: customerName.trim(),
      customerSignature: signatureData,
      customerPhoto,
      deliveredAt: new Date().toISOString()
    };
    let completedDelivery = { ...podStop, ...deliveryPayload };

    setPodSaving(true);
    try {
      if (isPreviewSession) {
        setStops(previous => previous.map(stop =>
          stop.id === podStop.id ? { ...stop, ...deliveryPayload } : stop
        ));
        const remainingStops = stops.filter(stop =>
          stop.id !== podStop.id
          && stop.assignedDriverId === currentUser?.id
          && !['DELIVERED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED']
            .includes(String(stop.status || '').toUpperCase())
        );
        if (remainingStops.length === 0 && currentUser?.role === 'DRIVER') {
          setDriverRouteStatus(currentUser.id, 'IDLE', 0);
        }
      } else {
        const {
          stop: completedStop,
          user: completedDriver,
          routeSequenceWarning,
          googleDriveWarning
        } = await apiRequest(
          `/api/stops/${encodeURIComponent(podStop.id)}/proof`,
          {
            method: 'POST',
            body: JSON.stringify({
              customerName: customerName.trim(),
              deliveryCode: deliveryCodeInput.trim(),
              driverNotes,
              customerSignature: signatureData,
              customerPhoto
            })
          }
        );
        completedDelivery = completedStop;
        setStops(previous => previous.map(stop =>
          stop.id === completedStop.id ? { ...stop, ...completedStop } : stop
        ));
        if (routeSequenceWarning) {
          setDeliveryOfferError(`Delivery completed. ${routeSequenceWarning}`);
        }
        if (googleDriveWarning) {
          setDeliveryOfferError(googleDriveWarning);
        }
        if (completedDriver) {
          setUsers(previous => previous.map(user =>
            user.id === completedDriver.id ? completedDriver : user
          ));
          setCurrentUser(previous => previous?.id === completedDriver.id ? completedDriver : previous);
        }
      }
    } catch (error) {
      console.error('Could not save proof of delivery:', error);
      setPodError(`Delivery proof was not saved: ${error.message}`);
      setPodSaving(false);
      return;
    }

    setPodStop(null);
    setDriverNotes('');
    setCustomerName('');
    setDeliveryCodeInput('');
    setCustomerPhoto('');
    setPodError('');
    setPhotoError('');
    setSignatureCaptured(false);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    setPodSaving(false);
    if (currentUser?.role === 'DRIVER') {
      setDeliveryCompletion({ stop: completedDelivery });
    } else {
      window.alert('Delivery completed and proof of delivery saved.');
    }
  };

  const clearActiveRoute = () => {
    const targetDriverId = currentUser?.role === 'DRIVER' ? currentUser.id : activeDriverId;
    const routeStops = stops.filter(stop => stop.assignedDriverId === targetDriverId);
    if (routeStops.length === 0) return;
    const confirmed = window.confirm(
      `Clear all ${routeStops.length} stops from this driver's route? This cannot be undone.`
    );
    if (!confirmed) return;

    setStops(prev => prev.filter(stop => stop.assignedDriverId !== targetDriverId));
    setSelectedStopId(null);
    setSearchQuery('');
  };

  // Dynamic Route Metrics
  const routeMetrics = useMemo(() => {
    let totalKm = 0;
    const mappedStops = activeDriverStops.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
    const path = [startDepot, ...mappedStops, startDepot];
    for (let i = 0; i < path.length - 1; i++) {
      totalKm += calcHaversineDistance(path[i].lat, path[i].lng, path[i + 1].lat, path[i + 1].lng);
    }
    const mins = Math.round(totalKm * 2.8) + (activeDriverStops.length * 10);
    return {
      totalKm: totalKm.toFixed(1),
      hours: Math.floor(mins / 60),
      mins: mins % 60,
      completed: activeDriverStops.filter(s => s.status === 'DELIVERED').length,
      total: activeDriverStops.length
    };
  }, [activeDriverStops]);
  const analytics = useMemo(() => {
    const now = new Date(clockNow);
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekStart = new Date(todayStart);
    const weekday = (weekStart.getDay() + 6) % 7;
    weekStart.setDate(weekStart.getDate() - weekday);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const completed = stops.filter(stop => {
      if (stop.status !== 'DELIVERED' || !stop.deliveredAt) return false;
      return Number.isFinite(new Date(stop.deliveredAt).getTime());
    });
    const completedAtOrAfter = (date) => completed.filter(stop => {
      const timestamp = new Date(stop.deliveredAt).getTime();
      return timestamp >= date.getTime() && timestamp <= now.getTime();
    });
    const daily = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(todayStart);
      date.setDate(todayStart.getDate() - (6 - index));
      const nextDate = new Date(date);
      nextDate.setDate(date.getDate() + 1);
      return {
        label: date.toLocaleDateString(undefined, { weekday: 'short' }),
        count: completed.filter(stop => {
          const deliveredAt = new Date(stop.deliveredAt);
          return deliveredAt >= date && deliveredAt < nextDate;
        }).length
      };
    });
    const monthly = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      const nextDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      return {
        label: date.toLocaleDateString(undefined, { month: 'short' }),
        count: completed.filter(stop => {
          const deliveredAt = new Date(stop.deliveredAt);
          return deliveredAt >= date && deliveredAt < nextDate;
        }).length
      };
    });

    return {
      today: daily[6].count,
      thisWeek: completedAtOrAfter(weekStart).length,
      thisMonth: completedAtOrAfter(monthStart).length,
      totalCompleted: completed.length,
      driverCount: driversList.length,
      activeDrivers: driversList.filter(driver =>
        driver.isTracking &&
        driver.locationUpdatedAt &&
        now.getTime() - new Date(driver.locationUpdatedAt).getTime() < 90_000
      ).length,
      daily,
      monthly,
      byDriver: driversList.map(driver => ({
        ...driver,
        deliveries: completed.filter(stop => stop.assignedDriverId === driver.id).length
      })).sort((a, b) => b.deliveries - a.deliveries)
    };
  }, [stops, driversList, clockNow]);
  const [analyticsPeriod, setAnalyticsPeriod] = useState('WEEK');

  // =========================================================================
  // RENDER SCREEN 1: AUTHENTICATION & LOGIN / REGISTRATION
  // =========================================================================
  const brandSplash = showBrandSplash && !currentUser ? (
    <IntroScreen
      onGetStarted={() => {
        setAuthTab(invitationToken ? 'REGISTER' : 'LOGIN');
        setShowPasswordHelp(false);
        setAuthError('');
        setShowBrandSplash(false);
      }}
      onLogin={() => {
        setAuthTab('LOGIN');
        setShowPasswordHelp(false);
        setAuthError('');
        setShowBrandSplash(false);
      }}
    />
  ) : null;

  const currentLoginNoticeKey = currentUser?.id
    ? `${currentUser.id}:${currentUser.role}`
    : '';
  const browserNotificationPermission = typeof window === 'undefined'
    || typeof window.Notification === 'undefined'
    ? 'unsupported'
    : window.Notification.permission;
  const loginLocationNotice = sessionValidated
    && credentialsReady
    && loginLocationNoticeDismissedFor !== currentLoginNoticeKey
    && Boolean(currentLoginNoticeKey)
    && ['ADMIN', 'DRIVER'].includes(currentUser?.role)
    && !isPreviewSession
    ? createPortal(
      <div className="fixed inset-0 z-[200] grid place-items-center overflow-y-auto bg-slate-950/70 p-4">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-location-login-title"
          aria-describedby="live-location-login-description"
          className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl sm:p-6"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-100 text-violet-700">
                <BellRing className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 id="live-location-login-title" className="text-base font-black">
                  Live location & notifications
                </h2>
                <p className="mt-1 text-[11px] font-medium text-slate-500">
                  Set up location updates for this sign-in.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLoginLocationNoticeDismissedFor(currentLoginNoticeKey)}
              aria-label="Close location and notification setup"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p id="live-location-login-description" className="mt-4 text-xs leading-relaxed text-slate-600">
            {currentUser.role === 'ADMIN'
              ? 'Admins do not share their own GPS location. Browser alerts can let you know when rider live location is available.'
              : 'Allow live location to appear to dispatch while you are working. You can stop sharing at any time.'}
          </p>

          {currentUser.role === 'DRIVER' && (
            <section className="mt-4 rounded-2xl border border-violet-200 bg-violet-50 p-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-violet-950">
                <MapPin className="h-4 w-4" aria-hidden="true" />
                <span>Rider live location</span>
              </div>
              {currentUser.driverProfileComplete === false ? (
                <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                  Complete your rider profile before enabling live location.
                </p>
              ) : isGpsActive ? (
                <p className="mt-2 text-[11px] font-semibold text-emerald-800" role="status">
                  Live location sharing is on.
                </p>
              ) : (
                <button
                  type="button"
                  data-haptic-toggle
                  onClick={() => toggleGpsBroadcastRef.current?.()}
                  className="mt-3 w-full rounded-xl bg-violet-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-violet-800"
                >
                  Allow live location
                </button>
              )}
              {gpsErrorMessage && (
                <p className="mt-2 text-[10px] leading-relaxed text-rose-700" role="status">
                  {gpsErrorMessage}
                </p>
              )}
            </section>
          )}

          <section className="mt-3 rounded-2xl border border-slate-200 p-3">
            <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
              <BellRing className="h-4 w-4 text-violet-700" aria-hidden="true" />
              <span>Browser notifications</span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
              A brief live-location alert is shown at sign-in when browser notifications are allowed. It never includes GPS coordinates.
            </p>
            {browserNotificationPermission === 'denied' ? (
              <p className="mt-2 text-[10px] font-semibold text-amber-800" role="status">
                Notifications are blocked. Allow them in this site’s browser settings.
              </p>
            ) : browserNotificationPermission === 'unsupported' ? (
              <p className="mt-2 text-[10px] font-semibold text-amber-800" role="status">
                This browser does not support desktop notifications.
              </p>
            ) : (
              <button
                type="button"
                onClick={enableLiveLocationNotifications}
                className="mt-3 w-full rounded-xl border border-violet-300 bg-white px-4 py-2.5 text-xs font-extrabold text-violet-800 hover:bg-violet-50"
              >
                {browserNotificationPermission === 'granted'
                  ? 'Send notification again'
                  : 'Allow notifications'}
              </button>
            )}
            {loginLocationNoticeFeedback && (
              <p className="mt-2 text-[10px] font-semibold text-slate-600" role="status" aria-live="polite">
                {loginLocationNoticeFeedback}
              </p>
            )}
          </section>

          <button
            type="button"
            onClick={() => setLoginLocationNoticeDismissedFor(currentLoginNoticeKey)}
            className="mt-4 w-full rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
          >
            Continue
          </button>
        </section>
      </div>,
      document.body
    )
    : null;

  if (!credentialsReady) {
    return (
      <main
        className="grid min-h-screen place-items-center bg-slate-950 px-6 text-center text-slate-100"
        role="status"
        aria-live="polite"
      >
        <div>
          <img src={BRAND_LOGO_URL} alt="DropLag" className="mx-auto mb-4 h-16 w-auto object-contain" />
          <p className="text-sm font-semibold text-slate-300">Connecting to DropLag...</p>
        </div>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <>
      {brandSplash}
      <div className="auth-screen min-h-screen w-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 font-sans select-none">
        <div className="max-h-[90dvh] w-full max-w-lg space-y-6 overflow-y-auto rounded-3xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:p-8">
          
          {/* LOGO & TITLE */}
          <div className="text-center space-y-2">
            <div className="mx-auto mb-1 flex h-24 w-48 items-center justify-center">
              <img
                src={orgLogoStore.byEmail[loginForm.email.trim().toLowerCase()] || BRAND_LOGO_URL}
                alt="DropLag"
                className={`max-h-full max-w-full object-contain ${
                  orgLogoStore.byEmail[loginForm.email.trim().toLowerCase()] ? '' : 'brand-logo-image'
                }`}
              />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white">DropLag Logistics</h1>
            <p className="text-xs text-slate-400 font-medium">Enterprise Driver Dispatch & Real-Time Logistics Platform</p>
          </div>

          {/* LOGIN vs REGISTER TAB SWITCHER */}
          {!invitationToken && (
          <div className="auth-tabs grid grid-cols-2 p-1 bg-slate-950 rounded-2xl border border-slate-800 text-xs font-bold">
            <button
              type="button"
              aria-pressed={authTab === 'LOGIN'}
              onClick={() => {
                setAuthTab('LOGIN');
                setPendingGoogleCredential('');
                setAuthError('');
              }}
              className={`auth-tab-button py-2 rounded-xl transition-all ${authTab === 'LOGIN' ? 'is-active bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'}`}
            >
              Log In
            </button>
            <button
              type="button"
              aria-pressed={authTab === 'REGISTER'}
              onClick={() => { setAuthTab('REGISTER'); setAuthError(''); }}
              className={`auth-tab-button py-2 rounded-xl transition-all ${authTab === 'REGISTER' ? 'is-active bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'}`}
            >
              Register Account
            </button>
          </div>
          )}

          {authError && (
            <div className="p-3 bg-rose-500/20 border border-rose-500/50 rounded-xl text-xs text-rose-300 font-semibold flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{authError}</span>
            </div>
          )}
          {!credentialsReady && (
            <p className="text-center text-[10px] text-slate-400">Connecting to the secure account service...</p>
          )}
          {!invitationToken && (
            <p className="auth-guidance text-center text-[10px] text-slate-500">
              Choose a passenger account to request rides, or create a driver account to apply to deliver.
            </p>
          )}

          {IS_LOCAL_WALKTHROUGH && (
            <section className="local-walkthrough">
              <p className="local-walkthrough-title">Local walkthrough · sample data only</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => startLocalWalkthrough('ADMIN')}>
                  Dispatcher flow
                </button>
                <button type="button" onClick={() => startLocalWalkthrough('DRIVER')}>
                  Rider flow
                </button>
              </div>
              <p className="local-walkthrough-note">
                Local only. No live account is created and preview rider offers are simulated.
              </p>
            </section>
          )}

          {/* TAB 1: LOGIN FORM */}
          {!invitationToken && authTab === 'LOGIN' && (
            <form
              onSubmit={showPasswordHelp
                ? (passwordResetCodeSent ? handlePasswordReset : showPasswordRecoveryHelp)
                : handleLogin}
              className="space-y-4 text-xs"
            >
              {showPasswordHelp ? (
                <>
                  {passwordResetCodeSent ? (
                    passwordResetComplete ? (
                      <p role="status" className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-[11px] leading-relaxed text-violet-900">
                        {passwordHelpMessage}
                      </p>
                    ) : (
                      <>
                        {!activePasswordResetToken && (
                          <div>
                            <label className="block text-slate-400 font-semibold mb-1">8-digit recovery code</label>
                            <input
                              type="text"
                              required
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              pattern="[0-9]{8}"
                              maxLength={8}
                              value={passwordResetCode}
                              onChange={event => setPasswordResetCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                              className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-slate-200 focus:border-violet-500 focus:outline-none"
                            />
                          </div>
                        )}
                        <div>
                          <label className="block text-slate-400 font-semibold mb-1">New password</label>
                          <input
                            type="password"
                            required
                            minLength={12}
                            autoComplete="new-password"
                            value={resetPassword}
                            onChange={event => setResetPassword(event.target.value)}
                            className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-slate-200 focus:border-violet-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-400 font-semibold mb-1">Confirm new password</label>
                          <input
                            type="password"
                            required
                            minLength={12}
                            autoComplete="new-password"
                            value={resetPasswordConfirm}
                            onChange={event => setResetPasswordConfirm(event.target.value)}
                            className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-slate-200 focus:border-violet-500 focus:outline-none"
                          />
                        </div>
                      </>
                    )
                  ) : (
                    <div>
                      <label className="block text-slate-400 font-semibold mb-1">Account Email</label>
                      <input
                        type="email"
                        required
                        value={passwordHelpEmail}
                        onChange={event => {
                          setPasswordHelpEmail(event.target.value);
                          setPasswordHelpMessage('');
                        }}
                        placeholder="you@company.com"
                        className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-slate-200 focus:border-violet-500 focus:outline-none"
                      />
                      <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
                        The recovery code is sent to this email.
                      </p>
                    </div>
                  )}

                  {passwordHelpMessage && (
                    <p role="status" className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-[11px] leading-relaxed text-violet-900">
                      {passwordHelpMessage}
                    </p>
                  )}

                  {!passwordResetComplete && (
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-violet-700 py-3 text-sm font-black text-white hover:bg-violet-800"
                    >
                      {passwordResetCodeSent ? 'Save new password' : 'Send recovery code'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowPasswordHelp(false);
                      setPasswordHelpMessage('');
                      setAuthError('');
                      setPasswordResetCodeSent(false);
                      setPasswordResetCode('');
                      if (activePasswordResetToken) {
                        setActivePasswordResetToken('');
                        window.history.replaceState({}, '', window.location.pathname);
                      }
                    }}
                    className="w-full text-center text-xs font-semibold text-violet-700 hover:underline"
                  >
                    Back to log in
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-slate-400 font-semibold mb-1">Email Address</label>
                    <input
                      type="email"
                      required
                      placeholder="admin@lagosexpress.com"
                      value={loginForm.email}
                      onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-slate-200 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  {orgLogoStore.byEmail[loginForm.email.trim().toLowerCase()] && (
                    <img
                      src={orgLogoStore.byEmail[loginForm.email.trim().toLowerCase()]}
                      alt="Your fleet logo"
                      className="mx-auto max-h-20 max-w-40 object-contain"
                    />
                  )}

                  <div>
                    <label className="block text-slate-400 font-semibold mb-1">Password</label>
                    <div className="relative">
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        required
                        placeholder="••••••••"
                        value={loginForm.password}
                        onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 pr-11 text-slate-200 focus:outline-none focus:border-emerald-500"
                      />

                      <button
                        type="button"
                        aria-pressed={showLoginPassword}
                        onClick={() => setShowLoginPassword(prev => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-emerald-400"
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      >
                        {showLoginPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-slate-300">
                    <input
                      type="checkbox"
                      checked={rememberLogin}
                      onChange={event => setRememberLogin(event.target.checked)}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    <span>Remember me on this device</span>
                  </label>

                  <button
                    type="submit"
                    disabled={!credentialsReady}
                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 text-slate-950 font-black text-sm rounded-xl transition-all shadow-lg shadow-emerald-500/20"
                  >
                    Log In to DropLag
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPasswordHelpEmail(loginForm.email);
                      setPasswordHelpMessage('');
                      setShowPasswordHelp(true);
                    }}
                    className="w-full text-right text-xs font-semibold text-violet-700 hover:underline"
                  >
                    Forgot password?
                  </button>
                </>
              )}
            </form>
          )}

          {!invitationToken && authTab === 'LOGIN' && !showPasswordHelp && (
            <div className="space-y-3">
              <div className="flex items-center gap-3 text-[10px] font-semibold text-slate-500">
                <span className="h-px flex-1 bg-slate-700" />
                <span>or</span>
                <span className="h-px flex-1 bg-slate-700" />
              </div>
              <GoogleSignInButton
                clientId={GOOGLE_CLIENT_ID}
                onCredential={handleGoogleSignIn}
              />
            </div>
          )}

          {/* TAB 2: REGISTER FORM */}
          {authTab === 'REGISTER' && (
            <form onSubmit={handleRegister} className="space-y-3 text-xs">
              
              {/* ROLE SELECTOR */}
              {invitationToken ? (
                <p className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-center font-bold text-violet-900">
                  Driver application for {registerForm.orgName || 'your invited fleet'}
                </p>
              ) : pendingGoogleCredential ? (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center font-bold text-emerald-900">
                  Google account verified. Enter your organization or fleet name to finish registration.
                </p>
              ) : (
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setPendingGoogleCredential('');
                    setAuthRole('ADMIN');
                  }}
                  className={`py-2 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 ${authRole === 'ADMIN' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>Admin</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingGoogleCredential('');
                    setAuthRole('DRIVER');
                  }}
                  className={`py-2 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 ${authRole === 'DRIVER' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Driver</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingGoogleCredential('');
                    setAuthRole('PASSENGER');
                  }}
                  className={`py-2 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 ${authRole === 'PASSENGER' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  <CarFront className="w-3.5 h-3.5" />
                  <span>Passenger</span>
                </button>
              </div>
              )}

              <div>
                <label className="block text-slate-400 font-semibold mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  placeholder={authRole === 'ADMIN' ? "e.g. Chief Dispatcher Alabi" : "e.g. Tunde Bakare"}
                  readOnly={Boolean(pendingGoogleCredential)}
                  value={registerForm.name}
                  onChange={(e) => setRegisterForm({ ...registerForm, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className={`grid grid-cols-1 gap-2${pendingGoogleCredential ? '' : ' sm:grid-cols-2'}`}>
                <div>
                  <label className="block text-slate-400 font-semibold mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="user@domain.com"
                    readOnly={Boolean(pendingGoogleCredential)}
                    value={registerForm.email}
                    onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>

               {!pendingGoogleCredential && (
               <>
               <div>
  <label className="block text-slate-400 font-semibold mb-1">Password</label>
  <div className="relative">
    <input
      type={showRegisterPassword ? 'text' : 'password'}
      required
      minLength={12}
      placeholder="••••••••"
      value={registerForm.password}
      onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 pr-10 text-slate-200 focus:outline-none focus:border-emerald-500"
    />
    <button
      type="button"
      onClick={() => setShowRegisterPassword(prev => !prev)}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-emerald-400"
      aria-label={showRegisterPassword ? 'Hide password' : 'Show password'}
    >
      {showRegisterPassword ? <EyeOff size={18} /> : <Eye size={18} />}
    </button>
  </div>
</div>

<div>
  <label className="block text-slate-400 font-semibold mb-1">Confirm Password</label>
  <div className="relative">
    <input
      type={showConfirmPassword ? 'text' : 'password'}
      required
      minLength={12}
      placeholder="Confirm your password"
      value={confirmPassword}
      onChange={(e) => setConfirmPassword(e.target.value)}
      aria-invalid={Boolean(confirmPassword && registerForm.password !== confirmPassword)}
      aria-describedby={
        confirmPassword && registerForm.password !== confirmPassword
          ? 'confirm-password-error'
          : undefined
      }
      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 pr-10 text-slate-200 focus:outline-none focus:border-emerald-500"
    />
    <button
      type="button"
      onClick={() => setShowConfirmPassword(prev => !prev)}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-emerald-400"
      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
    >
      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
    </button>
  </div>
  {confirmPassword && registerForm.password !== confirmPassword && (
    <p id="confirm-password-error" role="alert" className="mt-1 text-[10px] font-semibold text-rose-600">
      Passwords do not match.
    </p>
  )}
</div>
</>
)}
              </div>

              {/* ADMIN REGISTRATION: ORGANIZATION NAME */}
              {authRole === 'ADMIN' ? (
                <div className="space-y-3">
                  <label className="block text-slate-400 font-semibold mb-1">Organization / Fleet Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Lagos Express Courier Hub"
                    value={registerForm.orgName}
                    onChange={(e) => setRegisterForm({ ...registerForm, orgName: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              ) : authRole === 'DRIVER' ? (
                <p className="rounded-xl border border-violet-200 bg-violet-50 p-2.5 text-[10px] leading-relaxed text-violet-900">
                  Create your driver account first. You will be signed in and guided through your private profile and agreement before you can receive offers.
                </p>
              ) : (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[10px] leading-relaxed text-emerald-900">
                  Create a passenger account to get a ride estimate and submit ride requests. Payments and driver matching are not connected yet.
                </p>
              )}

              {authRole === 'DRIVER' && (
                <fieldset className="space-y-2">
                  <legend className="block text-xs font-semibold text-slate-600">Vehicle type</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {DRIVER_REGISTRATION_VEHICLES.map(({ vehicleType, label, color }) => {
                      const selected = registerForm.vehicleType === vehicleType;
                      return (
                        <button
                          key={vehicleType}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setRegisterForm(previous => ({ ...previous, vehicleType }))}
                          className={`flex min-h-[82px] flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 text-center transition-colors ${
                            selected
                              ? 'border-violet-500 bg-violet-50 ring-1 ring-violet-500'
                              : 'border-slate-200 bg-slate-50 hover:border-violet-300'
                          }`}
                        >
                          <VehicleTypeIcon vehicleType={vehicleType} className="h-8 w-10" style={{ color }} />
                          <span className="text-[11px] font-semibold text-slate-700">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              <button
                type="submit"
                disabled={!credentialsReady}
                className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 text-slate-950 font-black text-sm rounded-xl transition-all shadow-lg shadow-emerald-500/20"
              >
                Create {authRole === 'ADMIN' ? 'Dispatcher Admin' : authRole === 'PASSENGER' ? 'Passenger' : 'Driver'} Account
              </button>
              {pendingGoogleCredential && (
                <button
                  type="button"
                  onClick={() => {
                    setPendingGoogleCredential('');
                    setAuthError('');
                  }}
                  className="w-full text-center text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Use a different Google account
                </button>
              )}
            </form>
          )}

          {authTab === 'REGISTER' && !pendingGoogleCredential && (
            <div className="space-y-3">
              <div className="flex items-center gap-3 text-[10px] font-semibold text-slate-500">
                <span className="h-px flex-1 bg-slate-700" />
                <span>or</span>
                <span className="h-px flex-1 bg-slate-700" />
              </div>
              <GoogleSignInButton
                clientId={GOOGLE_CLIENT_ID}
                onCredential={handleGoogleSignIn}
                text="signup_with"
              />
            </div>
          )}

          {!invitationToken && authTab === 'REGISTER' && (
            <button
              type="button"
              onClick={() => {
                setAuthTab('LOGIN');
                setPendingGoogleCredential('');
                setAuthError('');
              }}
              className="w-full text-center text-xs font-semibold text-violet-700 hover:underline"
            >
              Already have an account? Log in
            </button>
          )}

          {selectedDriverRouteDetail && (
            <div className="fixed inset-0 z-[100000] flex items-end justify-center bg-slate-950/60 p-3 sm:items-center sm:p-6">
              <section
                className="max-h-[92dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-3xl bg-white p-4 text-slate-900 shadow-2xl sm:p-6"
                role="dialog"
                aria-modal="true"
                aria-labelledby="driver-route-detail-title"
              >
                <header className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700">Route stop</p>
                    <h2 id="driver-route-detail-title" className="mt-1 truncate text-lg font-extrabold">
                      {selectedDriverRouteDetail.name || selectedDriverRouteDetail.customerName || 'Delivery'}
                    </h2>
                    <p className="mt-1 break-words text-xs text-slate-600">
                      {selectedDriverRouteDetail.address || 'Address not provided'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDriverRouteDetailStopId('')}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
                    aria-label="Back to route list"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                </header>
                <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 p-3 text-xs">
                  <div>
                    <dt className="text-[10px] font-semibold text-slate-500">Status</dt>
                    <dd className="mt-1 font-bold text-slate-900">
                      {selectedDriverRouteStatus}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold text-slate-500">Route</dt>
                    <dd className="mt-1 font-bold text-slate-900">
                      Stop {selectedDriverRouteDetail.routeSequence ?? selectedDriverRouteDetail.routeOrder ?? '—'}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[10px] font-semibold text-slate-500">Pickup</dt>
                    <dd className="mt-1 break-words font-semibold text-slate-900">
                      {selectedDriverRouteDetail.pickupAddress || selectedDriverRouteDetail.pickupLocation || 'Pickup not provided'}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[10px] font-semibold text-slate-500">Current rider location</dt>
                    <dd className="mt-1 break-words font-semibold text-slate-900">
                      {currentUser.isTracking && Number.isFinite(currentUser.lat) && Number.isFinite(currentUser.lng)
                        ? `${currentUser.lat.toFixed(5)}, ${currentUser.lng.toFixed(5)}${currentUser.locationUpdatedAt ? ` · Updated ${formatRelativeTime(currentUser.locationUpdatedAt, clockNow)}` : ''}`
                        : 'Location is not currently being shared'}
                    </dd>
                  </div>
                </dl>
                <button
                  type="button"
                  onClick={() => setDriverRouteDetailStopId('')}
                  className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white hover:bg-emerald-700"
                >
                  View selected address on map
                </button>
                <DeliveryChatPanel
                  key={selectedDriverRouteDetail.id}
                  deliveryId={selectedDriverRouteDetail.id}
                  currentUserId={currentUser.id}
                  request={apiRequest}
                  autoOpen
                  conversationTitle="Chat and calls for this ride"
                />
              </section>
            </div>
          )}

        </div>
      </div>
      </>
    );
  }

  if (currentUser.role === 'CUSTOMER_CARE') {
    return (
      <React.Suspense fallback={<main className="cc-loading" role="status">Loading Customer Care…</main>}>
        <CustomerCareDashboard currentUser={currentUser} onLogout={handleLogout} request={apiRequest} />
      </React.Suspense>
    );
  }

  if (currentUser.role === 'PASSENGER') {
    return (
      <PassengerRideBooking
        currentUser={currentUser}
        onLogout={handleLogout}
        request={apiRequest}
        AddressInput={AddressAutocomplete}
      />
    );
  }

  if (currentUser.role === 'DRIVER' && currentUser.driverProfileComplete === false) {
    const updateApplication = (field, value) => {
      setDriverApplicationForm(previous => ({ ...previous, [field]: value }));
    };
    const chooseApplicationDocument = (documentKey, accepted) => {
      const field = documentKey === 'terms' ? 'termsAccepted' : 'dataNoticeAccepted';
      updateApplication(field, accepted);
      setDriverApplicationDocumentDecisions(previous => ({
        ...previous,
        [documentKey]: accepted
      }));
      setOpenDriverApplicationDocument(null);
      setDriverApplicationError('');
    };
    const getDocumentDecisionLabel = documentKey => {
      const decision = driverApplicationDocumentDecisions[documentKey];
      return decision === true ? 'Agreed' : decision === false ? 'Declined' : 'Choose Agree or Decline';
    };
    const handleApplicationPhoto = (field, file) => {
      if (!file) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 1_500_000) {
        setDriverApplicationError('Choose a JPEG, PNG, or WebP photo smaller than 1.5 MB.');
        return;
      }
      setDriverApplicationError('');
      updateApplication(field, file);
    };
    const textField = (field, label, options = {}) => (
      <label className="block text-xs font-semibold text-slate-700">
        {label}
        <input
          type={options.type || 'text'}
          required={options.required !== false}
          maxLength={options.maxLength || 100}
          value={driverApplicationForm[field]}
          onChange={event => updateApplication(field, event.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
        />
      </label>
    );
    const photoField = (field, label) => (
      <label className="block text-xs font-semibold text-slate-700">
        {label}
        <input
          type="file"
          required
          accept="image/jpeg,image/png,image/webp"
          onChange={event => handleApplicationPhoto(field, event.target.files?.[0])}
          className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-700 file:px-3 file:py-2 file:font-bold file:text-white"
        />
        {driverApplicationForm[field] && (
          <span className="mt-1 block text-[10px] font-medium text-emerald-700">
            {driverApplicationForm[field].name}
          </span>
        )}
      </label>
    );
    return (
      <>
      <main className="min-h-dvh overflow-y-auto bg-slate-100 px-4 py-8 text-slate-900">
        {openDriverApplicationDocument && createPortal(
          <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/60 p-3 sm:p-5">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="driver-application-document-title"
              className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
            >
              <header className="shrink-0 border-b border-slate-200 px-5 py-4 sm:px-7">
                <p className="text-[10px] font-bold uppercase tracking-wide text-violet-700">DropLag · English</p>
                <h2 id="driver-application-document-title" className="mt-1 text-lg font-extrabold text-slate-900">
                  {openDriverApplicationDocument === 'terms' ? 'Terms and Conditions' : 'Driver Data Notice'}
                </h2>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-7">
                {openDriverApplicationDocument === 'terms'
                  ? driverTermsText.split(/\n{2,}/).filter(paragraph => paragraph.trim()).map((paragraph, index) => {
                    const heading = paragraph.trim().match(/^#{1,6}\s+(.+)$/);
                    return heading
                      ? <h3 key={index} className="mt-4 text-sm font-bold text-slate-900">{heading[1]}</h3>
                      : <p key={index} className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{paragraph.replace(/\*\*/g, '')}</p>;
                  })
                  : <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{DRIVER_DATA_NOTICE_TEXT}</p>}
              </div>
              <footer className="grid shrink-0 grid-cols-2 gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:px-7">
                <button
                  type="button"
                  onClick={() => chooseApplicationDocument(openDriverApplicationDocument, false)}
                  className="rounded-xl border border-violet-300 px-4 py-3 text-xs font-extrabold text-violet-800 hover:bg-violet-50"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => chooseApplicationDocument(openDriverApplicationDocument, true)}
                  className="rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white hover:bg-violet-800"
                >
                  Agree
                </button>
              </footer>
            </section>
          </div>,
          document.body
        )}
        <section className="mx-auto max-w-3xl rounded-3xl border border-slate-200 bg-white p-5 shadow-xl sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wide text-violet-700">Driver onboarding</p>
              <h1 className="mt-1 text-2xl font-black">Complete your driver profile</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Your account is ready. Complete this private profile and review both documents to activate your driver profile and receive nearby offers.
              </p>
            </div>
            <button type="button" onClick={handleLogout} className="shrink-0 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
              Log out
            </button>
          </div>

          <form onSubmit={handleDriverApplicationSubmit} className="mt-6 space-y-6">
            <section className="space-y-3">
              <h2 className="text-sm font-extrabold text-slate-900">Personal and identity details</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {textField('fullName', 'Full legal name')}
                <label className="block text-xs font-semibold text-slate-700">
                  Account email
                  <input
                    type="email"
                    value={currentUser.email || ''}
                    readOnly
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-slate-100 p-3 text-sm text-slate-700"
                  />
                </label>
                {textField('phone', 'Phone number', { type: 'tel', maxLength: 40 })}
                <label className="block text-xs font-semibold text-slate-700">
                  Identity document
                  <select
                    value={driverApplicationForm.identityType}
                    onChange={event => updateApplication('identityType', event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
                  >
                    <option value="NIN">NIN</option>
                    <option value="PASSPORT">Passport</option>
                  </select>
                </label>
                {textField('identityNumber', 'NIN / passport number', { maxLength: 64 })}
                {textField('motherName', "Mother's full name")}
                {textField('fatherName', "Father's full name")}
                {textField('residentialAddress', 'Residential address', { maxLength: 250 })}
                {textField('zone', 'Operating area / zone')}
                {photoField('driverPhoto', 'Recent driver photograph')}
              </div>
            </section>

            <section className="space-y-3 border-t border-slate-200 pt-5">
              <h2 className="text-sm font-extrabold text-slate-900">Next of kin</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {textField('nextOfKinName', 'Next of kin full name')}
                {textField('nextOfKinPhone', 'Next of kin phone number', { type: 'tel', maxLength: 40 })}
                <label className="block text-xs font-semibold text-slate-700">
                  Next of kin identity document
                  <select
                    value={driverApplicationForm.nextOfKinIdentityType}
                    onChange={event => updateApplication('nextOfKinIdentityType', event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
                  >
                    <option value="NIN">NIN</option>
                    <option value="PASSPORT">Passport</option>
                  </select>
                </label>
                {textField('nextOfKinIdentityNumber', 'Next of kin NIN / passport number', { maxLength: 64 })}
                {photoField('nextOfKinPhoto', 'Next of kin photograph')}
              </div>
              <label className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                <input
                  type="checkbox"
                  required
                  checked={driverApplicationForm.nextOfKinConsent}
                  onChange={event => updateApplication('nextOfKinConsent', event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-violet-700"
                />
                <span>I confirm that my next of kin has agreed to my providing their contact, identity, and photograph information for emergency contact purposes.</span>
              </label>
            </section>

            <section className="space-y-3 border-t border-slate-200 pt-5">
              <h2 className="text-sm font-extrabold text-slate-900">Vehicle and delivery details</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Vehicle type
                  <select
                    required
                    value={driverApplicationForm.vehicleType}
                    onChange={event => updateApplication('vehicleType', event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
                  >
                    <option value="">Choose vehicle type</option>
                    <option value="MOTORCYCLE">Motorcycle</option>
                    <option value="CAR">Car</option>
                    <option value="BICYCLE">Bicycle</option>
                  </select>
                </label>
                {driverApplicationForm.vehicleType !== 'BICYCLE' && textField('vehicle', 'Vehicle registration / plate number')}
                {driverApplicationForm.vehicleType !== 'BICYCLE' && textField('driverLicenseNumber', "Driver's licence number", { maxLength: 64 })}
                {driverApplicationForm.vehicleType === 'CAR' && textField('vehicleMake', 'Vehicle make', { maxLength: 80 })}
                {driverApplicationForm.vehicleType === 'CAR' && textField('vehicleModel', 'Vehicle model', { maxLength: 80 })}
                {driverApplicationForm.vehicleType === 'CAR' && textField('vehicleYear', 'Vehicle year', { maxLength: 4 })}
                {driverApplicationForm.vehicleType === 'CAR' && textField('vehicleRegistration', 'Vehicle registration document / number', { maxLength: 64 })}
              </div>
            </section>

            <section className="space-y-3 border-t border-slate-200 pt-5">
              <h2 className="text-sm font-extrabold text-slate-900">Terms and privacy</h2>
              <div className="space-y-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => setOpenDriverApplicationDocument('terms')}
                    className="w-full text-left text-xs font-extrabold text-violet-800"
                  >
                    Read the Driver & Rider Terms and Conditions Agreement
                  </button>
                  <p className={`mt-2 text-[10px] font-bold ${
                    driverApplicationDocumentDecisions.terms === false ? 'text-rose-700' : 'text-slate-500'
                  }`}>
                    {getDocumentDecisionLabel('terms')}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => setOpenDriverApplicationDocument('dataNotice')}
                    className="w-full text-left text-xs font-extrabold text-violet-800"
                  >
                    Read the driver data notice
                  </button>
                  <p className={`mt-2 text-[10px] font-bold ${
                    driverApplicationDocumentDecisions.dataNotice === false ? 'text-rose-700' : 'text-slate-500'
                  }`}>
                    {getDocumentDecisionLabel('dataNotice')}
                  </p>
                </div>
              </div>
            </section>

            {driverApplicationError && (
              <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-semibold text-rose-800">{driverApplicationError}</p>
            )}
            <button
              type="submit"
              disabled={driverApplicationSaving}
              className="w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-violet-800 disabled:cursor-wait disabled:opacity-50"
            >
              {driverApplicationSaving ? 'Saving securely...' : 'Complete profile and activate driver account'}
            </button>
          </form>
        </section>
      </main>
      {loginLocationNotice}
      </>
    );
  }

  // =========================================================================
  // MAIN APP INTERFACE (LOGGED IN STATE)
  // =========================================================================
  return (
    <>
    {brandSplash}
    {loginLocationNotice}
    {dispatchNotificationError && !profileMenuOpen && createPortal(
      <div className="profile-menu-notification-toast" role="alert">
        <span>{dispatchNotificationError}</span>
        <button
          type="button"
          onClick={() => setDispatchNotificationError('')}
          aria-label="Dismiss notification error"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>,
      document.body
    )}
    <div
      data-theme={currentUser.role === 'DRIVER'
        ? (isDarkMode ? 'dark' : 'light')
        : currentUser.role === 'ADMIN'
          ? (isAdminDarkMode ? 'dark' : 'light')
          : undefined}
      className={`app-shell ${currentUser.role === 'ADMIN' ? 'admin-dashboard' : 'driver-dashboard'} ${currentUser.role === 'ADMIN' && activeAdminView === 'ROUTES' ? 'is-route-planner' : ''} ${(currentUser.role === 'DRIVER' && isDarkMode) || (currentUser.role === 'ADMIN' && isAdminDarkMode) ? 'is-dark-mode' : ''} flex h-dvh min-h-0 w-full flex-col overflow-y-auto bg-slate-950 font-sans text-slate-100 ${currentUser.role === 'DRIVER' ? 'select-text' : 'select-none'} md:flex-row md:overflow-hidden`}
    >
      {currentUser.role === 'DRIVER' ? (
        <Suspense fallback={<main className="grid h-dvh w-full place-items-center bg-slate-950 text-sm font-bold text-slate-300">Loading rider dashboard…</main>}>
        <RiderDashboard
          currentUser={currentUser}
          isDarkMode={isDarkMode}
          onToggleDarkMode={() => setIsDarkMode(mode => !mode)}
          logoUrl={currentOrgLogo}
          now={clockNow}
          routes={driverRouteStops}
          offers={deliveryOffers}
          selectedStopId={selectedStopId}
          gpsActive={isGpsActive}
          gpsStatus={gpsStatus}
          gpsError={gpsErrorMessage}
          availabilitySaving={availabilitySaving}
          availabilityError={availabilityError}
          dispatchProfileForm={dispatchProfileForm}
          dispatchProfileSaving={dispatchProfileSaving}
          dispatchProfileError={dispatchProfileError}
          payoutForm={payoutForm}
          payoutSaving={payoutSaving}
          payoutError={payoutError}
          payoutNotice={payoutNotice}
          deliveryOfferError={deliveryOfferError}
          deliveryCompletion={deliveryCompletion}
          onDismissDeliveryCompletion={() => setDeliveryCompletion(null)}
          routeStatus={driverRouteStatus}
          respondingOfferId={respondingOfferId}
          isPreviewSession={isPreviewSession}
          request={apiRequest}
          admins={users.filter(user => user.role === 'ADMIN')}
          mapContent={(
            <div className="relative h-full w-full">
              <FleetMap
                center={mapCenter}
                currentLocation={null}
                followDriverLocation={mapDriverIsLive && mapDriverHasCoordinates}
                drivers={mapDriverHasCoordinates ? [currentUser] : []}
                stops={[
                  ...driverRouteStops,
                  ...deliveryOffers
                    .map(offer => offer.stop)
                    .filter(stop => stop && !driverRouteStops.some(routeStop => routeStop.id === stop.id))
                ]}
                now={clockNow}
                selectedDriverId={currentUser.id}
                selectedStopId={selectedStopId}
                onDriverSelect={() => {}}
                onStopSelect={setSelectedStopId}
              />
            </div>
          )}
          onLogout={handleLogout}
          onOpenSupport={() => setSupportChatOpen(true)}
          onToggleGps={toggleGpsBroadcast}
          onToggleAvailability={toggleRiderAvailability}
          onDispatchProfileChange={(field, value) => setDispatchProfileForm(previous => ({
            ...previous,
            [field]: value
          }))}
          onSaveDispatchProfile={saveDispatchProfile}
          onPayoutChange={(field, value) => setPayoutForm(previous => ({
            ...previous,
            [field]: value
          }))}
          onSavePayout={handlePayoutSubmit}
          onSetRouteStatus={status => {
            setDriverRouteStatus(currentUser.id, status, driverRouteStopCount);
            if (status === 'IN_PROGRESS' && !isGpsActive) toggleGpsBroadcast();
          }}
          onRespondToOffer={respondToDeliveryOffer}
          onSelectStop={stop => {
            rememberRecentStop(stop.id);
            setSelectedStopId(stop.id);
          }}
          onConfirmPickup={confirmDeliveryPickup}
          onMarkDelivered={stop => {
            setCustomerName('');
            setCustomerPhoto('');
            setPhotoError('');
            setPodError('');
            setSignatureCaptured(false);
            setDeliveryCodeInput('');
            setDriverNotes('');
            setPodStop(stop);
          }}
          onOpenNavigation={stop => launchSingleStopMapNav(stop)}
        />
        </Suspense>
      ) : (
      <>
      {currentUser.role === 'ADMIN' && mobileSidebarOpen && (
        <button
          type="button"
          className="admin-sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* --- SIDEBAR PANEL (~25% WIDTH) --- */}
      <div className={`admin-dashboard-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${mobileSidebarOpen ? 'is-mobile-open' : ''} z-20 flex max-h-[55dvh] w-full shrink-0 flex-col border-b border-slate-800 bg-slate-900 shadow-2xl transition-all duration-300 md:h-full md:max-h-none md:border-b-0 md:border-r ${
        sidebarCollapsed ? 'md:w-16' : 'md:w-80 md:max-w-[24rem]'
      }`}>

        {/* SIDEBAR HEADER */}
        <div className="admin-sidebar-header p-3.5 border-b border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            {!sidebarCollapsed && (
              <div className="admin-route-standard-brand flex items-center space-x-2 min-w-0">
                <img
                  src={currentOrgLogo}
                  alt={`${currentUser.orgName || 'Fleet'} logo`}
                  className={`h-8 w-16 shrink-0 object-contain ${currentOrgLogo === BRAND_LOGO_URL ? 'brand-logo-image' : ''}`}
                />
                <div className="truncate">
                  <h1 className="font-black text-sm tracking-tight text-emerald-400 truncate">
                    DropLag
                  </h1>
                  <p className="text-[10px] font-bold text-slate-400 flex items-center space-x-1">
                    <User className="w-3 h-3 text-blue-400" />
                    <span>{currentUser.orgName || 'Fleet workspace'}</span>
                  </p>
                </div>
              </div>
            )}
            {sidebarCollapsed && (
              <img
                src={currentOrgLogo}
                alt={`${currentUser.orgName || 'Fleet'} logo`}
                className={`admin-route-collapsed-logo h-6 w-8 shrink-0 object-contain ${currentOrgLogo === BRAND_LOGO_URL ? 'brand-logo-image' : ''}`}
              />
            )}

            {currentUser.role === 'ADMIN' && activeAdminView === 'ROUTES' && (
              <div className="admin-route-mobile-greeting">
                <img src={currentOrgLogo} alt="" />
                <div>
                  <strong>Good</strong>
                  <p><User aria-hidden="true" />{currentUser.name} (ADMIN)</p>
                </div>
              </div>
            )}

            <button
              type="button"
              aria-label={currentUser.role === 'ADMIN' && activeAdminView === 'ROUTES'
                ? 'Back to overview'
                : sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => {
                if (currentUser.role === 'ADMIN' && activeAdminView === 'ROUTES') {
                  setMobileSidebarOpen(false);
                  setActiveAdminView('OVERVIEW');
                } else {
                  setSidebarCollapsed(!sidebarCollapsed);
                }
              }}
              className="p-1.5 rounded-lg border bg-slate-800 border-slate-700 text-slate-300 hover:text-white"
            >
              {currentUser.role === 'ADMIN' && activeAdminView === 'ROUTES'
                ? <ChevronLeft className="w-4 h-4" />
                : sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>

        </div>

        {currentUser.role === 'ADMIN' && (
          <button
            type="button"
            className="admin-sidebar-profile"
            aria-current={activeAdminView === 'SETTINGS' ? 'page' : undefined}
            aria-label={`Open profile settings for ${currentUser.name || 'administrator'}`}
            onClick={() => {
              setMobileSidebarOpen(false);
              setProfileMenuOpen(false);
              setActiveAdminView('SETTINGS');
            }}
          >
            <span className="admin-sidebar-profile-avatar" aria-hidden="true">
              {String(currentUser.name || 'Admin').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}
            </span>
            <span className="admin-sidebar-profile-copy">
              <strong>{currentUser.name || 'Administrator'}</strong>
              <small>{currentUser.email || currentUser.orgName || 'Administrator account'}</small>
            </span>
          </button>
        )}

        {currentUser.role === 'ADMIN' && (
          <nav className="admin-sidebar-nav" aria-label="Admin navigation">
            {ADMIN_NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={activeAdminView === id ? 'page' : undefined}
                aria-label={sidebarCollapsed ? label : undefined}
                title={sidebarCollapsed ? label : undefined}
                onClick={() => {
                  setActiveAdminView(id);
                  setMobileSidebarOpen(false);
                }}
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}

        {/* SIDEBAR MAIN CONTROLS */}
        {currentUser.role === 'DRIVER' && !sidebarCollapsed && (
          <div className="admin-sidebar-controls flex-1 overflow-y-auto p-3.5 space-y-3">
            {currentUser.role === 'DRIVER' && !isPreviewSession && currentUser.ownerAdminId && (
              <DirectDriverChatPanel
                driverId={currentUser.id}
                adminId={currentUser.ownerAdminId}
                currentUserId={currentUser.id}
                role="DRIVER"
                request={apiRequest}
              />
            )}
            {/* ADMIN FLEET SELECTION WORKFLOW */}
            {currentUser.role === 'ADMIN' ? (
              <>
              <details className="admin-advanced-route-settings">
                <summary>{businessBatchConsent ? 'Cross-business batches enabled' : 'Route settings'}</summary>
                <label className="mt-2 block rounded-xl border border-slate-700 bg-slate-900 p-2.5 text-[9px] text-slate-200">
                  <span className="mb-1.5 block">Courier pickup radius</span>
                  <select
                    value={pickupRadiusKm}
                    onChange={event => updatePickupRadius(Number(event.target.value))}
                    disabled={isPreviewSession}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
                  >
                    {[3, 5, 7, 10].map(radius => (
                      <option key={radius} value={radius}>{radius} km</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-950/30 p-2.5 text-[9px] text-sky-100">
                  <input
                    type="checkbox"
                    checked={businessBatchConsent}
                    onChange={event => updateBusinessBatchConsent(event.target.checked)}
                    disabled={isPreviewSession}
                    className="mt-0.5 accent-sky-500"
                  />
                  <span>
                    Allow cross-business delivery batches. Other businesses and the rider must also opt in.
                  </span>
                </label>
              </details>
              {stops.some(stop => !stop.assignedDriverId) && (
                <details className="admin-unassigned-stops rounded-xl border border-amber-500/30 bg-slate-950 p-2.5">
                  <summary>
                    Unassigned stops ({stops.filter(stop => !stop.assignedDriverId).length})
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {stops.filter(stop => !stop.assignedDriverId).map(stop => (
                      <div key={stop.id} className="space-y-1">
                        <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 p-2">
                          <button
                            type="button"
                            onClick={() => focusStopOnMap(stop)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <span className="block truncate text-[10px] font-bold text-slate-200">{stop.name}</span>
                            <span className="block truncate text-[9px] text-slate-500">{stop.address}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => requestRidersForStop(stop)}
                            className="rounded-md border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-[9px] font-bold text-violet-200 hover:bg-violet-500/20"
                          >
                            Find riders
                          </button>
                          <button
                            type="button"
                            disabled={!activeDriverId}
                            onClick={() => requestRidersForStop(stop, activeDriverId)}
                            className="rounded-md bg-emerald-500/15 px-2 py-1 text-[9px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Offer selected
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${stop.name}`}
                            onClick={() => deleteStop(stop)}
                            className="rounded-md p-1 text-rose-300 hover:bg-rose-500/15"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        {deliverySearchFeedback?.stopId === stop.id && (
                          <p
                            role={deliverySearchFeedback.state === 'error' ? 'alert' : 'status'}
                            className={`rounded-lg px-2 py-1.5 text-[9px] ${
                              deliverySearchFeedback.state === 'error'
                                ? 'bg-rose-950/50 text-rose-200'
                                : deliverySearchFeedback.state === 'accepted'
                                  ? 'bg-emerald-950/50 text-emerald-200'
                                  : 'bg-violet-950/50 text-violet-200'
                            }`}
                          >
                            {deliverySearchFeedback.message}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              </>
            ) : (
              <div className="space-y-3">
                {deliveryOfferError && (
                  <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-2.5 text-[10px] font-semibold text-rose-800">
                    {deliveryOfferError}
                  </p>
                )}
                <section className="rounded-2xl border border-violet-200 bg-white p-3">
                  <h3 className="text-xs font-extrabold text-violet-950">Private payout details</h3>
                  <p className="mt-1 text-[9px] leading-relaxed text-slate-500">
                    Your bank name and account number are encrypted and visible only to you and authorized platform personnel. Businesses cannot view them.
                  </p>
                  <form onSubmit={handlePayoutSubmit} className="mt-3 space-y-2">
                    <label className="block text-[10px] font-semibold text-slate-600">
                      Bank name
                      <input
                        type="text"
                        required
                        maxLength={100}
                        list="driver-bank-options"
                        value={payoutForm.bankName}
                        onChange={event => setPayoutForm(previous => ({ ...previous, bankName: event.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900"
                      />
                      <datalist id="driver-bank-options">
                        {[
                          'Access Bank', 'Ecobank Nigeria', 'Fidelity Bank', 'First Bank of Nigeria',
                          'First City Monument Bank', 'Guaranty Trust Bank', 'Keystone Bank',
                          'Kuda Bank', 'Moniepoint MFB', 'OPay', 'PalmPay', 'Polaris Bank',
                          'Providus Bank', 'Stanbic IBTC Bank', 'Sterling Bank', 'Union Bank',
                          'United Bank for Africa', 'Wema Bank', 'Zenith Bank'
                        ].map(bank => <option key={bank} value={bank} />)}
                      </datalist>
                    </label>
                    <label className="block text-[10px] font-semibold text-slate-600">
                      10-digit account number
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={10}
                        pattern="[0-9]{10}"
                        value={payoutForm.bankAccountNumber}
                        onChange={event => setPayoutForm(previous => ({
                          ...previous,
                          bankAccountNumber: event.target.value.replace(/\D/g, '').slice(0, 10)
                        }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900"
                      />
                    </label>
                    {payoutError && <p role="alert" className="text-[9px] font-semibold text-rose-700">{payoutError}</p>}
                    {payoutNotice && <p role="status" className="text-[9px] font-semibold text-emerald-700">{payoutNotice}</p>}
                    <button
                      type="submit"
                      disabled={payoutSaving}
                      className="w-full rounded-lg bg-violet-700 py-2 text-[10px] font-extrabold text-white disabled:opacity-50"
                    >
                      {payoutSaving ? 'Saving securely...' : 'Save payout details'}
                    </button>
                  </form>
                </section>
                {deliveryOffers.length > 0 && (
                  <section className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold text-amber-950">Delivery offers</h3>
                      <span className="rounded-full bg-white px-2 py-1 text-[9px] font-bold text-amber-800">
                        {deliveryOffers.length} available
                      </span>
                    </div>
                    {deliveryOffers.map(offer => {
                      const pickupPoint = `${offer.stop.pickupLat},${offer.stop.pickupLng}`;
                      const routeStops = offer.batch && offer.batchStops?.length > 1
                        ? offer.batchStops
                        : [offer.stop];
                      const totalPackages = routeStops.reduce(
                        (total, batchStop) => total + Number(batchStop.packages || 0),
                        0
                      );
                      const totalWeightKg = routeStops.reduce(
                        (total, batchStop) => total + Number(batchStop.packageWeightKg || 0),
                        0
                      );
                      const destinationPoints = routeStops.map(batchStop => `${batchStop.lat},${batchStop.lng}`);
                      const mapUrl = googleMapsDirectionsUrl({
                        origin: pickupPoint,
                        destination: destinationPoints.at(-1),
                        waypoints: destinationPoints.slice(0, -1)
                      });
                      return (
                        <article key={offer.id} className="rounded-xl border border-amber-200 bg-white p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-[11px] font-extrabold text-slate-900">{offer.businessName}</p>
                              <p className="mt-0.5 text-[9px] text-slate-500">
                                Offer expires {new Date(offer.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </p>
                            </div>
                            <span className="rounded-md bg-violet-50 px-2 py-1 text-[9px] font-bold text-violet-800">
                              {offer.stop.priority || 'NORMAL'}
                            </span>
                          </div>
                          <div className="mt-2 space-y-1.5 text-[10px]">
                            {offer.batch && offer.batchStops?.length > 1 && (
                              <div className="rounded-lg bg-violet-50 p-2 text-violet-950">
                                <p className="font-extrabold">
                                  Multi-stop trip · {offer.batchStops.length} destinations
                                </p>
                                {offer.batchStops.map((batchStop, index) => (
                                  <p key={batchStop.id} className="mt-1 text-slate-700">
                                    {index + 1}. {batchStop.pickupAddress} → {batchStop.address}
                                    {batchStop.deliveryDeadlineAt
                                      ? ` · due ${new Date(batchStop.deliveryDeadlineAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                      : ''}
                                  </p>
                                ))}
                                {Number.isFinite(offer.route?.distanceKm) && (
                                  <p className="mt-1 font-semibold">
                                    Road route {offer.route.distanceKm.toFixed(1)} km · ETA {new Date(offer.route.estimatedArrivalAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </p>
                                )}
                              </div>
                            )}
                            <p><strong className="text-slate-700">Pickup:</strong> <span className="text-slate-600">{offer.stop.pickupAddress}</span></p>
                            <p><strong className="text-slate-700">Delivery:</strong> <span className="text-slate-600">{offer.stop.address}</span></p>
                            <p className="text-slate-500">
                              {offer.pickupDistanceKm?.toFixed(1) ?? '—'} km straight-line to pickup
                            </p>
                            {routeStops.length > 1
                              ? <p className="text-slate-500">The rider route is sequenced after acceptance.</p>
                              : <DeliveryRouteEstimate offer={offer} />}
                            <p className="text-slate-500">
                              {totalPackages || 1} package(s) for the trip
                              {offer.stop.packageDescription ? ` · ${offer.stop.packageDescription}` : ''}
                              {offer.stop.packageSize ? ` · ${offer.stop.packageSize.toLowerCase()}` : ''}
                              {totalWeightKg ? ` · ${totalWeightKg} kg total` : ''}
                            </p>
                            {offer.stop.riderEarningsNgn !== null && offer.stop.riderEarningsNgn !== undefined && (
                              <p className="font-bold text-emerald-800">
                                Proposed earnings: NGN {Number(offer.stop.riderEarningsNgn).toLocaleString()}
                              </p>
                            )}
                          </div>
                          <a
                            href={mapUrl.toString()}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[9px] font-bold text-violet-800 hover:bg-violet-50"
                          >
                            <MapPin className="h-3 w-3" />
                            {routeStops.length > 1 ? 'View full route map' : 'View pickup and delivery map'}
                          </a>
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={respondingOfferId === offer.id}
                              onClick={() => respondToDeliveryOffer(offer, 'accept')}
                              className="flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-2 text-[10px] font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {respondingOfferId === offer.id
                                ? 'Submitting...'
                                : (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                      {offer.batch && offer.batchStops?.length > 1
                                        ? `Accept ${offer.batchStops.length}-delivery route`
                                        : 'Accept delivery'}
                                    </span>
                                  </>
                                )}
                            </button>
                            <button
                              type="button"
                              disabled={respondingOfferId === offer.id}
                              onClick={() => respondToDeliveryOffer(offer, 'reject')}
                              className="rounded-lg border border-slate-300 px-2 py-2 text-[10px] font-extrabold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                )}
                {driverRouteStatus !== 'IDLE' && (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50 p-3.5">
                    <div className="flex items-start gap-3">
                      <span className="rounded-xl bg-white p-2 text-violet-700 shadow-sm">
                        <Radio className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-violet-950">
                          {driverRouteStatus === 'PENDING' ? 'New route assigned' : driverRouteStatus === 'ACCEPTED' ? 'Route accepted' : 'Journey in progress'}
                        </p>
                        <p className="mt-1 text-[10px] text-violet-800">
                          {driverRouteStopCount} stop{driverRouteStopCount === 1 ? '' : 's'} · {driverRouteStops.filter(stop => stop.status === 'DELIVERED').length} completed
                        </p>
                      </div>
                    </div>
                    {driverRouteStatus === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => setDriverRouteStatus(currentUser.id, 'ACCEPTED')}
                        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-violet-700 py-2.5 text-xs font-extrabold text-white hover:bg-violet-800"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Accept route</span>
                      </button>
                    )}
                    {driverRouteStatus === 'ACCEPTED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDriverRouteStatus(currentUser.id, 'IN_PROGRESS');
                          if (!isGpsActive) toggleGpsBroadcast();
                        }}
                        className="mt-3 w-full rounded-xl bg-violet-700 py-2.5 text-xs font-extrabold text-white hover:bg-violet-800"
                      >
                        Start journey
                      </button>
                    )}
                  </div>
                )}
                <div className="rounded-2xl border border-violet-200 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-violet-950">Delivery availability</p>
                      <p className="mt-1 text-[9px] text-slate-500">
                        This is separate from sharing your live location.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-pressed={currentUser.isAvailable === true}
                      onClick={toggleRiderAvailability}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-[10px] font-extrabold ${
                        currentUser.isAvailable
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {currentUser.isAvailable ? 'Available' : 'Unavailable'}
                    </button>
                  </div>
                  {currentUser.isAvailable && !(isGpsActive || currentUser.isTracking) && (
                    <p className="text-[9px] text-amber-700">
                      Turn on live location to appear in nearby rider discovery.
                    </p>
                  )}
                </div>
                <div className="rounded-2xl border border-violet-200 bg-white p-3">
                  <p className="text-xs font-bold text-violet-950">Delivery capacity and consent</p>
                  <p className="mt-1 text-[9px] text-slate-500">
                    Batching is offered only when capacity, package sizes and delivery deadlines are known.
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="text-[9px] font-semibold text-slate-600">
                      Maximum packages
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={dispatchProfileForm.maxPackageCount}
                        onChange={event => setDispatchProfileForm(previous => ({
                          ...previous,
                          maxPackageCount: event.target.value === '' ? '' : Number(event.target.value)
                        }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800"
                      />
                    </label>
                    <label className="text-[9px] font-semibold text-slate-600">
                      Maximum load (kg)
                      <input
                        type="number"
                        min="0.1"
                        max="1000"
                        step="0.1"
                        value={dispatchProfileForm.maxPackageWeightKg}
                        onChange={event => setDispatchProfileForm(previous => ({
                          ...previous,
                          maxPackageWeightKg: event.target.value === '' ? '' : Number(event.target.value)
                        }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800"
                      />
                    </label>
                  </div>
                  <label className="mt-2 block text-[9px] font-semibold text-slate-600">
                    Largest package size
                    <select
                      value={dispatchProfileForm.maxPackageSize}
                      onChange={event => setDispatchProfileForm(previous => ({
                        ...previous,
                        maxPackageSize: event.target.value
                      }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-800"
                    >
                      <option value="">Not specified</option>
                      <option value="SMALL">Small</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LARGE">Large</option>
                    </select>
                  </label>
                  <label className="mt-2 flex items-start gap-2 text-[9px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={dispatchProfileForm.acceptsCrossBusinessBatches}
                      onChange={event => setDispatchProfileForm(previous => ({
                        ...previous,
                        acceptsCrossBusinessBatches: event.target.checked
                      }))}
                      className="mt-0.5 accent-violet-700"
                    />
                    <span>I consent to eligible batches containing deliveries from other businesses.</span>
                  </label>
                  {dispatchProfileError && (
                    <p role="alert" className="mt-2 text-[9px] text-rose-700">{dispatchProfileError}</p>
                  )}
                  <button
                    type="button"
                    onClick={saveDispatchProfile}
                    disabled={dispatchProfileSaving}
                    className="mt-2 w-full rounded-lg bg-violet-700 py-2 text-[10px] font-extrabold text-white disabled:opacity-50"
                  >
                    {dispatchProfileSaving ? 'Saving...' : 'Save dispatch profile'}
                  </button>
                </div>
                <div className="rounded-2xl border border-violet-200 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-bold text-violet-950">
                    <span className="flex items-center gap-1.5">
                      <Radio className={`h-4 w-4 ${isGpsActive ? 'animate-pulse text-violet-700' : 'text-slate-400'}`} />
                      <span>Live location</span>
                    </span>
                    <span className="max-w-[55%] text-right text-[10px] font-semibold leading-tight text-slate-500" role="status" aria-live="polite">
                      {isGpsActive && gpsPos && gpsStatus === 'Sharing live location' ? `${gpsSpeed} km/h` : gpsStatus}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-pressed={isGpsActive}
                    onClick={toggleGpsBroadcast}
                    className={`w-full rounded-xl py-2.5 text-xs font-extrabold transition-all ${
                      isGpsActive ? 'bg-rose-50 text-rose-700' : 'bg-violet-700 text-white hover:bg-violet-800'
                    }`}
                  >
                    <span>{isGpsActive ? 'Stop sharing location' : 'Share live location'}</span>
                  </button>
                  <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                    Your recent location is visible to dispatchers while sharing is on. Keep this app open for ongoing updates.
                  </p>
                </div>
              </div>
            )}

            {/* ROUTE ACTIONS: ADD STOP MANUALLY & OPTIMIZE */}
            {currentUser.role === 'ADMIN' && (
            <div className="admin-route-actions space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={openAddStopModal}
                  className="py-2.5 px-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-emerald-500/20 flex items-center justify-center space-x-1 transition-all"
                >
                  <Plus className="w-4 h-4 stroke-3" />
                  <span>Add Stop Manually</span>
                </button>

                <button
                  onClick={optimizeClosestToFarthest}
                  disabled={routeSequenceSaving || isPreviewSession || stops.filter(stop =>
                    stop.assignedDriverId === (currentUser.role === 'DRIVER' ? currentUser.id : activeDriverId)
                    && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(stop.dispatchStatus)
                  ).length < 2}
                  className="py-2.5 px-2 bg-amber-500 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40 text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-amber-500/20 flex items-center justify-center space-x-1 transition-all"
                >
                  <ArrowDownUp className="w-4 h-4 stroke-[3]" />
                  <span>{routeSequenceSaving ? 'Calculating road route...' : 'Closest to Farthest'}</span>
                </button>
              </div>
              <p className="text-[9px] text-slate-500">
                Uses the rider’s latest GPS fix and Valhalla road distance. The saved sequence is shared with the rider and your business dashboard.
              </p>
              {routeSequenceSummary && (
                <p role="status" className="text-[9px] font-semibold text-emerald-700">
                  Road route saved: {routeSequenceSummary.distanceKm.toFixed(1)} km · about {routeSequenceSummary.durationMinutes} min.
                </p>
              )}
              {deliveryOfferError && (
                <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-2 text-[9px] font-semibold text-rose-800">
                  {deliveryOfferError}
                </p>
              )}

              <div className="space-y-1.5">
                <label className="block text-[10px] font-semibold text-slate-400">OpenStreetMap navigation origin</label>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="text"
                    value={routeOriginAddress}
                    onChange={(event) => updateRouteOriginAddress(event.target.value)}
                    placeholder="Driver location or enter coordinates"
                    className="min-w-0 flex-1 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={setRouteOriginToCurrentLocation}
                    className="shrink-0 py-2 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-[10px] rounded-xl"
                  >
                    Use current location
                  </button>
                </div>
                <p className="text-[9px] text-slate-500">Closest-to-farthest always uses the rider’s latest shared GPS location.</p>
              </div>

              <button
                onClick={launchMultiStopMapNav}
                className="w-full py-2 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs rounded-xl flex items-center justify-center space-x-2 transition-all"
              >
                <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  Open {Math.min(activeDriverStops.length, 10)}-Stop Route in OpenStreetMap
                </span>
              </button>
              <button
                onClick={clearActiveRoute}
                disabled={!stops.some(stop =>
                  stop.assignedDriverId === (currentUser.role === 'DRIVER' ? currentUser.id : activeDriverId)
                )}
                className="w-full py-2 px-3 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-rose-300 font-bold text-xs rounded-xl flex items-center justify-center space-x-2 transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear This Route</span>
              </button>

              {/* SEARCH INPUT */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Filter stops or addresses..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            )}

            {activeChatStop && (
              <div className="space-y-2 border-b border-slate-800 pb-3">
                <div className="flex items-center justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <p className="text-[9px] font-extrabold uppercase tracking-wide text-emerald-300">
                      {currentUser.role === 'ADMIN' ? 'Rider assigned' : 'Business contact'}
                    </p>
                    <p className="truncate text-xs font-bold text-slate-100">
                      {currentUser.role === 'ADMIN'
                        ? activeChatDriver?.name || 'Assigned rider'
                        : activeChatBusiness?.orgName || activeChatBusiness?.name || activeChatStop.orgName || 'Your business'}
                    </p>
                    <p className="truncate text-[9px] text-slate-400">
                      {currentUser.role === 'ADMIN'
                        ? [activeChatDriver?.vehicle, activeChatDriver?.phone].filter(Boolean).join(' · ') || activeChatStop.dispatchStatus?.replaceAll('_', ' ')
                        : activeChatStop.dispatchStatus?.replaceAll('_', ' ')}
                    </p>
                  </div>
                  {currentUser.role === 'ADMIN' && (
                    <button
                      type="button"
                      disabled={isPreviewSession || cancellingAssignmentId === activeChatStop.id}
                      onClick={() => cancelDriverAssignment(activeChatStop)}
                      title={isPreviewSession ? 'Assignment actions are disabled in preview mode.' : 'Release this rider and keep the delivery open.'}
                      className="shrink-0 rounded-lg border border-rose-400/40 px-2.5 py-2 text-[9px] font-bold text-rose-200 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {cancellingAssignmentId === activeChatStop.id ? 'Removing…' : 'Cancel rider'}
                    </button>
                  )}
                </div>
                {assignmentActionError && <p role="alert" className="text-[9px] font-semibold text-rose-300">{assignmentActionError}</p>}
                {currentUser.role === 'ADMIN'
                  && !isPreviewSession
                  && activeChatDriver?.ownerAdminId === currentUser.id && (
                  <DirectDriverChatPanel
                    key={activeChatDriver.id}
                    driverId={activeChatDriver.id}
                    adminId={currentUser.id}
                    currentUserId={currentUser.id}
                    role="ADMIN"
                    peerName={activeChatDriver?.name || 'Assigned rider'}
                    request={apiRequest}
                  />
                )}
              </div>
            )}

            {/* STOP LIST */}
            <div className="admin-stop-list space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400 px-1 font-semibold">
                <span>Stops ({activeDriverStops.length})</span>
                {currentUser.role === 'ADMIN' && (
                  <span className="text-[10px] text-amber-400">
                    {activeDriverStops.some(stop => Number.isInteger(stop.routeSequence))
                      ? 'Calculated road sequence'
                      : 'Use arrows to reorder'}
                  </span>
                )}
              </div>
              {activeDriverStops.some(stop => stop.routeSequenceStatus === 'READY') && (
                <p className="rounded-lg border border-sky-700/40 bg-sky-950/30 px-2.5 py-2 text-[9px] leading-relaxed text-sky-100">
                  Start → {activeDriverStops
                    .filter(stop => Number.isInteger(stop.routeSequence))
                    .map(stop => `Stop ${stop.routeSequence}`)
                    .join(' → ')}
                  {(() => {
                    const first = activeDriverStops.find(stop => stop.routeSequenceStatus === 'READY');
                    const totalKm = activeDriverStops.reduce((sum, stop) => sum + (stop.routeDistanceKm || 0), 0);
                    const totalMinutes = activeDriverStops.reduce((sum, stop) => sum + (stop.routeDurationMinutes || 0), 0);
                    return first
                      ? ` · ${totalKm.toFixed(1)} km · about ${totalMinutes} min`
                      : '';
                  })()}
                </p>
              )}
              {activeDriverStops.some(stop => stop.routeSequenceStatus === 'UNAVAILABLE') && (
                <p role="status" className="rounded-lg border border-amber-700/40 bg-amber-950/30 px-2.5 py-2 text-[9px] text-amber-100">
                  Road sequence needs recalculation: {activeDriverStops.find(stop => stop.routeSequenceStatus === 'UNAVAILABLE')?.routeSequenceError || 'routing or fresh GPS is unavailable.'}
                </p>
              )}

              {activeDriverStops.map((stop, idx) => {
                  const isSelected = selectedStopId === stop.id;
                  const stopNumber = stop.routeSequence ?? idx + 1;
                  const stopDistance = Number.isFinite(stop.routeDistanceKm) ? stop.routeDistanceKm : null;

                  return (
                    <div
                      key={stop.id}
                      onClick={() => focusStopOnMap(stop)}
                      className={`p-3 border rounded-xl transition-all cursor-pointer relative space-y-2 ${
                        isSelected
                          ? 'border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-500/10'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start space-x-2.5">
                        <div className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] font-mono mt-0.5 shrink-0 ${
                          ['DELIVERED', 'COMPLETED'].includes(String(stop.dispatchStatus || stop.status).toUpperCase())
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-blue-600 text-white'
                        }`}>
                          {stopNumber}
                          {['DELIVERED', 'COMPLETED'].includes(String(stop.dispatchStatus || stop.status).toUpperCase())
                            && <Check className="ml-0.5 h-3 w-3" aria-label="Delivered" />}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold truncate text-slate-200">{stop.name}</h4>
                            <span className="text-[8px] px-1.5 py-0.5 bg-slate-800 text-slate-400 rounded font-extrabold">
                              {stop.priority}
                            </span>
                          </div>

                          <p className="text-[10px] text-slate-400 truncate mt-0.5">{stop.address}</p>
                          {stop.dispatchStatus && (
                            <span className="mt-1 inline-block rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[8px] font-bold text-violet-200">
                              {stop.dispatchStatus.replaceAll('_', ' ')}
                            </span>
                          )}
                          {currentUser.role === 'ADMIN' && stop.assignedDriverId && (
                            <div className="mt-1 flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-[9px] text-slate-400">
                                {(() => {
                                  const assignedRider = driversList.find(driver => driver.id === stop.assignedDriverId);
                                  return `Rider: ${assignedRider?.name || 'Assigned'}${assignedRider?.vehicle ? ` · ${assignedRider.vehicle}` : ''}`;
                                })()}
                              </span>
                              <button
                                type="button"
                                onClick={event => {
                                  event.stopPropagation();
                                  setActiveDriverId(stop.assignedDriverId);
                                  setMapExpanded(true);
                                }}
                                className="shrink-0 rounded-md border border-violet-500/30 px-1.5 py-0.5 text-[8px] font-bold text-violet-200 hover:bg-violet-500/10"
                              >
                                Track rider
                              </button>
                            </div>
                          )}
                          {currentUser.role === 'ADMIN'
                            && stop.assignedDriverId
                            && driversList.find(driver => driver.id === stop.assignedDriverId)?.phone && (
                              <a
                                href={`tel:${driversList.find(driver => driver.id === stop.assignedDriverId).phone}`}
                                onClick={event => event.stopPropagation()}
                                className="mt-1 inline-flex items-center gap-1 text-[9px] font-semibold text-emerald-300 hover:text-emerald-200"
                              >
                                <Phone className="h-3 w-3" />
                                Contact rider
                              </a>
                            )}
                          {stop.receiverPhone && (
                            <a
                              href={`tel:${stop.receiverPhone}`}
                              onClick={event => event.stopPropagation()}
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300 hover:text-emerald-200"
                            >
                              <Phone className="h-3 w-3" />
                              <span>{stop.receiverPhone}</span>
                            </a>
                          )}
                          {currentUser.role === 'ADMIN'
                            && stop.deliveryVerificationRequired
                            && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(
                              String(stop.dispatchStatus || stop.status || '').toUpperCase()
                            ) && (
                            <div className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 p-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[9px] font-bold text-amber-200">Recipient delivery code</span>
                                {deliveryVerificationCodes[stop.id]?.code && (
                                  <span className="inline-flex items-center gap-2">
                                    <code className="inline-flex min-w-[4.5rem] items-center justify-center rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 font-mono text-base font-black tracking-[0.3em] text-amber-950 shadow-sm">
                                      {deliveryVerificationCodes[stop.id].code}
                                    </code>
                                    <button
                                      type="button"
                                      onClick={async event => {
                                        event.stopPropagation();
                                        try {
                                          await navigator.clipboard.writeText(deliveryVerificationCodes[stop.id].code);
                                          setDeliveryCodeCopiedId(stop.id);
                                        } catch (error) {
                                          console.error('Could not copy recipient delivery code:', error);
                                          setDeliveryOfferError('Could not copy the code automatically. Select and copy it manually.');
                                        }
                                      }}
                                      className="rounded border border-amber-200/30 px-2 py-1 text-[9px] font-bold text-amber-100 hover:bg-amber-100/10"
                                    >
                                      {deliveryCodeCopiedId === stop.id ? 'Copied' : 'Copy'}
                                    </button>
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-[9px] text-amber-100/80">
                                {deliveryVerificationCodes[stop.id]?.issued
                                  ? 'Share this code privately with the recipient by call or in person. The rider must enter it before delivery.'
                                  : 'Generate a unique code, then share it privately with the recipient before delivery.'}
                              </p>
                              <button
                                type="button"
                                disabled={verificationCodeIssuingId === stop.id}
                                onClick={async event => {
                                  event.stopPropagation();
                                  try {
                                    await issueDeliveryVerificationCode(stop.id);
                                    setDeliveryOfferError('');
                                  } catch (error) {
                                    console.error('Could not generate recipient delivery code:', error);
                                    setDeliveryOfferError(`Recipient code could not be generated: ${error.message}`);
                                  }
                                }}
                                className="mt-1 rounded-md border border-amber-200/30 px-2 py-1 text-[9px] font-bold text-amber-100 hover:bg-amber-100/10 disabled:cursor-wait disabled:opacity-50"
                              >
                                {verificationCodeIssuingId === stop.id
                                  ? 'Generating...'
                                  : deliveryVerificationCodes[stop.id]?.issued
                                    ? 'Generate new code'
                                    : 'Generate code'}
                              </button>
                            </div>
                          )}
                          {(showStopDistances || Number.isInteger(stop.routeSequence)) && (
                            <p className="mt-1 text-[10px] font-semibold text-emerald-300">
                              {stopDistance === null
                                ? stop.routeSequenceStatus === 'UNAVAILABLE'
                                  ? 'Road distance unavailable'
                                  : 'Road distance not calculated'
                                : `${stop.routeDurationMinutes} min · ${stopDistance.toFixed(1)} km from previous route point`}
                            </p>
                          )}

                          <div className="flex items-center space-x-2 mt-1 text-[9px] text-slate-400 font-mono">
                            <span className="flex items-center space-x-1">
                              <Clock className="w-3 h-3 text-slate-500" />
                              <span>{stop.timeWindow}</span>
                            </span>
                            {stop.packages > 0 && (
                              <span className="flex items-center space-x-1">
                                <Package className="w-3 h-3 text-slate-500" />
                                <span>{stop.packages} pkgs</span>
                              </span>
                            )}
                          </div>
                          {stop.status === 'DELIVERED' && stop.customerName && (
                            <div className="mt-2 flex items-center space-x-2 text-[10px] text-emerald-300">
                              <span>Received by {stop.customerName}</span>
                              {stop.customerPhoto && (
                                <a href={stop.customerPhoto} target="_blank" rel="noreferrer">
                                  <img
                                    src={stop.customerPhoto}
                                    alt={`Delivery proof for ${stop.name}`}
                                    className="h-8 w-8 rounded border border-slate-700 object-cover"
                                  />
                                </a>
                              )}
                              {['DELIVERED', 'COMPLETED'].includes(String(stop.dispatchStatus || stop.status).toUpperCase())
                                && stop.deliveredAt && (
                                <p className="mt-1 text-[9px] font-semibold text-emerald-700">
                                  Delivered {new Date(stop.deliveredAt).toLocaleString()}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* STOP CARD BUTTONS */}
                      <div className="pt-2 border-t border-slate-800/80 flex items-center space-x-1.5">
                        {currentUser.role === 'ADMIN' && (
                        <>
                        <button
                          type="button"
                          aria-label={`Move ${stop.name} closer in the route`}
                          title={Number.isInteger(stop.routeSequence)
                            ? 'Recalculate Closest to Farthest to change the saved road sequence'
                            : 'Move closer'}
                          disabled={idx === 0 || Boolean(searchQuery) || Number.isInteger(stop.routeSequence)}
                          onClick={(event) => {
                            event.stopPropagation();
                            moveStop(stop.id, -1);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${stop.name} farther in the route`}
                          title={Number.isInteger(stop.routeSequence)
                            ? 'Recalculate Closest to Farthest to change the saved road sequence'
                            : 'Move farther'}
                          disabled={idx === activeDriverStops.length - 1 || Boolean(searchQuery) || Number.isInteger(stop.routeSequence)}
                          onClick={(event) => {
                            event.stopPropagation();
                            moveStop(stop.id, 1);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        </>
                        )}
                        <button
                          onClick={(e) => launchSingleStopMapNav(stop, e)}
                          className="flex-1 py-1 px-2 bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 text-emerald-400 font-bold text-[10px] rounded-lg flex items-center justify-center space-x-1 transition-all"
                        >
                          <Target className="w-3 h-3" />
                          <span>Google Maps</span>
                        </button>

                        {currentUser.role === 'DRIVER' && stop.dispatchStatus === 'HEADING_TO_PICKUP' && (
                          <button
                            type="button"
                            onClick={event => {
                              event.stopPropagation();
                              confirmDeliveryPickup(stop);
                            }}
                            className="rounded-lg bg-amber-500 px-2 py-1 text-[9px] font-extrabold text-slate-950 hover:bg-amber-400"
                          >
                            Confirm pickup
                          </button>
                        )}

                        {stop.status !== 'DELIVERED' ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                            setCustomerName('');
                            setCustomerPhoto('');
                            setPhotoError('');
                            setPodError('');
                            setSignatureCaptured(false);
                            setDeliveryCodeInput('');
                            setDriverNotes('');
                            setPodStop(stop);
                          }}
                          aria-label={`Mark ${stop.name} delivered`}
                          className="py-1 px-2 bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 text-emerald-300 font-bold text-[10px] rounded-lg flex items-center space-x-1"
                          >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Mark Delivered</span>
                          </button>
                        ) : (
                          <span className="py-1 px-2 bg-emerald-500/10 text-emerald-400 font-extrabold text-[9px] rounded flex items-center space-x-1">
                            <Check className="w-3 h-3" />
                            <span>Delivered</span>
                          </span>
                        )}
                        {currentUser.role === 'ADMIN' && (
                          <button
                            type="button"
                            aria-label={`Delete ${stop.name}`}
                            title="Delete stop"
                            onClick={event => {
                              event.stopPropagation();
                              deleteStop(stop);
                            }}
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                    </div>
                  );
                })}
            </div>

          </div>
        )}

      </div>

      {!showDeliveryTypePicker && (currentUser.role === 'ADMIN' && activeAdminView !== 'ROUTES' ? (
        <Suspense fallback={<main className="grid h-dvh w-full place-items-center bg-violet-50 text-sm font-bold text-violet-950">Loading admin dashboard…</main>}>
        <AdminDashboard
          page={activeAdminView}
          currentUser={currentUser}
          isDarkMode={isAdminDarkMode}
          onToggleDarkMode={() => setIsAdminDarkMode(mode => !mode)}
          request={apiRequest}
          isPreviewSession={isPreviewSession}
          stops={stops}
          drivers={driversList}
          selectedStopId={selectedStopId}
          now={clockNow}
          activeRider={selectedMapRider || driversList.find(driver => driver.id === activeDriverId) || null}
          mapContent={(
            <div className="relative h-full w-full">
              <FleetMap
                center={dashboardMapCenter}
                currentLocation={currentLocationPoint}
                followDriverLocation={focusedDriverIsLive}
                drivers={mapDisplayDrivers}
                stops={mapVisibleStops}
                now={clockNow}
                selectedDriverId={activeDriverId}
                selectedStopId={selectedStopId}
                onDriverSelect={selectDriverToTrack}
                onStopSelect={stopId => {
                  rememberRecentStop(stopId);
                  setSelectedStopId(stopId);
                }}
              />
            </div>
          )}
          profileMenu={profileMenu}
          search={dashboardSearchQuery}
          onSearchChange={setDashboardSearchQuery}
          onStartDelivery={() => {
            openDropLagSendFlow();
            setMobileSidebarOpen(false);
          }}
          onOpenSupport={() => setSupportChatOpen(true)}
          onTrackDriver={(driverId, stopId) => {
            selectDriverToTrack(driverId);
            setSelectedStopId(stopId || null);
            setActiveAdminView('LIVE_TRACKING');
          }}
          onNavigate={view => {
            setActiveAdminView(view);
            setMobileSidebarOpen(false);
          }}
          onOpenMenu={() => {
            setSidebarCollapsed(false);
            setMobileSidebarOpen(true);
          }}
          onRememberRide={rememberRecentStop}
          onStopUpdate={updatedStop => setStops(previous => previous.map(stop =>
            stop.id === updatedStop.id ? updatedStop : stop
          ))}
          notificationDeliveryId={dispatchNotificationDeliveryId}
          onNotificationNavigationComplete={setDispatchNotificationDeliveryId}
          notificationSoundSettings={{
            request: apiRequest,
            soundId: notificationSoundId,
            onSoundChange: onNotificationSoundChange,
            onEnableSound: () => void enableNotificationSound(),
            onPreviewSound: soundId => void previewNotificationSound(soundId),
            audioReady: notificationAudioReady,
            audioError: notificationAudioError,
            preferenceError: notificationPreferenceError
          }}
        />
        </Suspense>
      ) : currentUser.role === 'ADMIN' && activeAdminView === 'LEGACY_ANALYTICS' ? (
      <main className="flex min-h-[42dvh] flex-1 flex-col overflow-y-auto bg-violet-50 p-4 text-slate-950 sm:p-6 md:min-h-0 md:p-8">
        <div className="mx-auto w-full max-w-6xl space-y-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-violet-700">Admin dashboard</p>
              <h2 className="mt-1 text-2xl font-black text-violet-950">Fleet analytics</h2>
              <p className="mt-1 text-xs text-slate-600">Completed delivery stops across your fleet. Fuel and cash costs are not tracked.</p>
            </div>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <span className="hidden rounded-full border border-violet-200 bg-white px-3 py-1 text-[10px] font-bold text-violet-800 sm:inline">
                Updated from recorded deliveries
              </span>
              {profileMenu}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[
              { label: 'Delivered today', value: analytics.today },
              { label: 'Delivered this week', value: analytics.thisWeek },
              { label: 'Delivered this month', value: analytics.thisMonth },
              { label: 'Drivers in your fleet', value: analytics.driverCount }
            ].map(metric => (
              <section key={metric.label} className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{metric.label}</p>
                <p className="mt-2 text-3xl font-black text-violet-800">{metric.value}</p>
              </section>
            ))}
          </div>

          <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-violet-950">Delivery activity</h3>
                <p className="mt-1 text-[10px] text-slate-500">
                  {analyticsPeriod === 'WEEK' ? 'Daily completed deliveries over the last 7 days' : 'Monthly completed deliveries over the last 6 months'}
                </p>
              </div>
              <div className="flex gap-1 rounded-xl bg-violet-50 p-1">
                <button
                  type="button"
                  onClick={() => setAnalyticsPeriod('WEEK')}
                  aria-pressed={analyticsPeriod === 'WEEK'}
                  className={`rounded-lg px-3 py-1.5 text-[10px] font-bold ${
                    analyticsPeriod === 'WEEK' ? 'bg-violet-700 text-white' : 'text-violet-800'
                  }`}
                >
                  Week
                </button>
                <button
                  type="button"
                  onClick={() => setAnalyticsPeriod('MONTH')}
                  aria-pressed={analyticsPeriod === 'MONTH'}
                  className={`rounded-lg px-3 py-1.5 text-[10px] font-bold ${
                    analyticsPeriod === 'MONTH' ? 'bg-violet-700 text-white' : 'text-violet-800'
                  }`}
                >
                  Month
                </button>
              </div>
            </div>
            {(() => {
              const chartData = analyticsPeriod === 'WEEK' ? analytics.daily : analytics.monthly;
              const maximum = Math.max(1, ...chartData.map(item => item.count));
              return (
                <div className="grid h-48 grid-cols-7 items-end gap-2 sm:h-56 sm:gap-4">
                  {chartData.map(item => (
                    <div key={item.label} className="flex h-full min-w-0 flex-col items-center justify-end gap-2">
                      <span className="text-[10px] font-bold text-violet-900">{item.count}</span>
                      <div className="flex h-36 w-full items-end rounded-t-lg bg-violet-50 sm:h-44">
                        <div
                          className="w-full rounded-t-lg bg-violet-600 transition-all"
                          style={{ height: `${Math.max(item.count ? 8 : 2, (item.count / maximum) * 100)}%` }}
                          title={`${item.count} deliveries`}
                        />
                      </div>
                      <span className="text-[9px] font-semibold text-slate-500">{item.label}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </section>

          <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-violet-950">Driver activity</h3>
                <p className="mt-1 text-[10px] text-slate-500">
                  {analytics.activeDrivers} driver{analytics.activeDrivers === 1 ? '' : 's'} currently sharing a recent live location
                </p>
              </div>
              <Users className="h-5 w-5 text-violet-700" />
            </div>
            {analytics.byDriver.length === 0 ? (
              <p className="rounded-xl bg-violet-50 p-3 text-xs text-slate-600">No drivers have joined this fleet yet.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {analytics.byDriver.map(driver => (
                  <div key={driver.id} className="flex items-center justify-between gap-3 rounded-xl border border-violet-100 bg-violet-50/60 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-800">{driver.name}</p>
                      <p className="truncate text-[10px] text-slate-500">{driver.zone || driver.email}</p>
                    </div>
                    <span className="shrink-0 rounded-lg bg-white px-2 py-1 text-[10px] font-extrabold text-violet-800">
                      {driver.deliveries} delivered
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
      ) : (
      <>
      {/* --- COMPACT GOOGLE MAP DISPLAY --- */}
      <div className={`admin-map-panel relative flex w-full min-w-0 flex-col overflow-hidden bg-slate-950 md:w-auto md:flex-1 ${
        mapExpanded
          ? 'is-expanded fixed inset-0 z-50 h-dvh'
          : 'h-[42dvh] min-h-[280px] shrink-0 md:h-full md:min-h-0'
      }`}>

        <div className="admin-map-toolbar z-10 flex min-h-12 items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/90 px-3 py-2 backdrop-blur-md sm:px-4">
          <button
            type="button"
            onClick={() => {
              if (showDeliveryMap) {
                setShowDeliveryMap(false);
                setShowAddStopModal(true);
                setMapExpanded(false);
                return;
              }
              if (mapExpanded) setShowCandidateMap(false);
              setMapExpanded(!mapExpanded);
            }}
            aria-label={showDeliveryMap ? 'Back to delivery details' : mapExpanded ? 'Return to route' : 'Expand map'}
            title={showDeliveryMap ? 'Back to delivery details' : mapExpanded ? 'Return to route' : 'Expand map'}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-bold text-slate-800 hover:bg-slate-50"
          >
            {showDeliveryMap || mapExpanded
              ? <Minimize2 className="h-3.5 w-3.5" />
              : <Maximize2 className="h-3.5 w-3.5" />}
            <span>{showDeliveryMap ? 'Edit details' : mapExpanded ? 'Back' : 'Expand map'}</span>
          </button>
          <div className="admin-map-actions flex items-center gap-2">
            <a
              href={openStreetMapUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[9px] font-bold text-emerald-300 hover:bg-emerald-500/20 sm:px-2.5 sm:text-[10px]"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">Open in OpenStreetMap</span>
              <span className="sm:hidden">OpenStreetMap</span>
            </a>
            {profileMenu}
          </div>
        </div>

        {/* Map follows the selected driver's next stop, or the selected stop. */}
        <div className="admin-map-canvas flex-1 relative w-full h-full">
          <FleetMap
            center={mapCenter}
            currentLocation={currentLocationPoint}
            followDriverLocation={mapDriverIsLive && mapDriverHasCoordinates}
            mobileBottomSheetVisible={!mapExpanded}
            drivers={mapDisplayDrivers}
            stops={mapVisibleStops}
            now={clockNow}
            selectedDriverId={activeDriverId}
            selectedStopId={selectedStopId}
            onDriverSelect={driverId => {
              if (currentUser.role === 'ADMIN') selectDriverToTrack(driverId);
            }}
            onStopSelect={setSelectedStopId}
          />
        </div>

      </div>
      {currentUser.role === 'ADMIN'
        && activeAdminView === 'ROUTES' && (
        <Suspense fallback={<main className="grid h-dvh w-full place-items-center bg-slate-950 text-sm font-bold text-slate-300">Loading route planner…</main>}>
        <MobileDispatchRouteUi
          currentUser={currentUser}
          visible={!showDeliveryTypePicker && !showAddStopModal && !showDeliveryMap}
          activeAdminView={activeAdminView}
          navItems={ADMIN_NAV_ITEMS}
          activeDriver={selectedDriver}
          drivers={driversList}
          stops={stops}
          routeStops={activeDriverStops}
          selectedStopId={selectedStopId}
          recentStopIds={recentStopIds}
          routeMetrics={routeMetrics}
          routeSequenceSummary={routeSequenceSummary}
          routeSequenceSaving={routeSequenceSaving}
          canOptimizeRoute={!isPreviewSession && !routeSequenceSaving && activeDriverStops.filter(stop =>
            !['DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED']
              .includes(String(stop.dispatchStatus || stop.status || '').toUpperCase())
          ).length >= 2}
          deliveryOfferError={deliveryOfferError}
          mapExpanded={mapExpanded}
          menuOpen={mobileSidebarOpen}
          onOpenMenu={() => setMobileSidebarOpen(true)}
          onCloseMenu={() => setMobileSidebarOpen(false)}
          onToggleProfileMenu={() => setProfileMenuOpen(open => !open)}
          onToggleMap={() => {
            if (mapExpanded) setShowCandidateMap(false);
            setMapExpanded(previous => !previous);
          }}
          onNavigate={view => {
            setActiveAdminView(view);
            setMobileSidebarOpen(false);
          }}
          onTrackRider={(driverId, stopId) => openRiderLiveTracking(driverId, stopId)}
          onOpenAddStop={openDropLagSendFlow}
          onOptimizeRoute={optimizeClosestToFarthest}
          onOpenRoute={launchMultiStopMapNav}
          onSelectStop={stopId => {
            rememberRecentStop(stopId);
            openRiderLiveTracking(activeDriverId, stopId);
          }}
          onNavigateNext={stop => {
            rememberRecentStop(stop.id);
            launchSingleStopMapNav(stop);
          }}
        />
        </Suspense>
      )}
      </>
      ))}
      </>
      )}

      {!showDeliveryMap && bookingStop
        && ['SEARCHING', 'MATCHED', 'RIDERS', 'CHAT', 'RIDER_CHAT'].includes(activeDeliveryBookingStep) && (
        <button
          type="button"
          onClick={() => {
            setShowDeliveryMap(true);
            setDeliveryBookingSheetExpanded(true);
            setMapExpanded(true);
          }}
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-[55] flex items-center gap-2 rounded-full bg-violet-700 px-4 py-3 text-sm font-extrabold text-white shadow-xl hover:bg-violet-800"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          {activeDeliveryBookingStep === 'SEARCHING' ? 'Return to rider search' : 'Open rider menu'}
        </button>
      )}

      {showDeliveryMap && isDropLagSendFlow && (
        <div className="delivery-booking-map-backdrop" aria-hidden="true">
          <FleetMap
            center={mapCenter}
            currentLocation={currentLocationPoint}
            followDriverLocation={focusedDriverIsLive}
            drivers={mapDisplayDrivers}
            stops={mapVisibleStops}
            now={clockNow}
            selectedDriverId={activeDriverId}
            selectedStopId={selectedStopId}
            onDriverSelect={selectDriverToTrack}
            onStopSelect={stopId => {
              rememberRecentStop(stopId);
              setSelectedStopId(stopId);
            }}
          />
        </div>
      )}
      {showDeliveryMap && (
        <section
          aria-labelledby="delivery-map-title"
          className={`delivery-booking-sheet fixed inset-x-0 bottom-0 z-[60] mx-auto flex w-full max-w-2xl flex-col overflow-hidden border border-slate-200 bg-white text-slate-900 shadow-2xl ${
            activeDeliveryBookingStep === 'RIDER_CHAT'
              ? 'is-rider-chat'
              : activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider
              ? 'is-rider-profile'
              : activeDeliveryBookingStep === 'RIDERS'
              ? 'is-rider-directory'
              : `rounded-t-3xl sm:bottom-4 sm:rounded-3xl ${activeDeliveryBookingStep === 'REVIEW' ? 'max-h-[92dvh]' : deliveryBookingSheetExpanded ? 'max-h-[82dvh]' : 'max-h-[43dvh]'}`
          }`}
        >
          {!['RIDERS', 'RIDER_CHAT'].includes(activeDeliveryBookingStep) && (
            <button
              type="button"
              className="delivery-booking-sheet-handle mx-auto mt-2 h-7 w-16 shrink-0 rounded-full"
              aria-label={deliveryBookingSheetExpanded ? 'Collapse delivery panel' : 'Expand delivery panel'}
              aria-expanded={deliveryBookingSheetExpanded}
              onPointerDown={event => {
                deliverySheetPointerYRef.current = event.clientY;
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerUp={event => {
                const startY = deliverySheetPointerYRef.current;
                deliverySheetPointerYRef.current = null;
                if (startY === null) return;
                const movement = event.clientY - startY;
                setDeliveryBookingSheetExpanded(Math.abs(movement) > 24
                  ? movement < 0
                  : expanded => !expanded);
              }}
              onPointerCancel={() => { deliverySheetPointerYRef.current = null; }}
            >
              <span />
            </button>
          )}
          <div className={`delivery-booking-sheet-content min-h-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-5 sm:pb-5 ${
            activeDeliveryBookingStep === 'RIDERS' ? 'flex-1' : ''
          } ${
            activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider ? 'delivery-rider-profile-content' : ''
          } ${
            activeDeliveryBookingStep === 'RIDER_CHAT' ? 'delivery-rider-chat-content' : ''
          }`}>
            <div className={`mb-4 flex items-start justify-between gap-3 ${
              activeDeliveryBookingStep === 'RIDER_CHAT'
                ? 'delivery-rider-profile-header'
                : activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider
                ? 'delivery-rider-profile-header'
                : activeDeliveryBookingStep === 'RIDERS'
                  ? 'sticky top-0 z-10 -mx-4 bg-white px-4 pb-3 pt-1 sm:-mx-5 sm:px-5'
                  : ''
            }`}>
              {activeDeliveryBookingStep === 'RIDER_CHAT' ? (
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDeliveryBookingStep('RIDERS')}
                    aria-label="Back to rider tracking"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-700 hover:bg-slate-100"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-violet-100 text-sm font-extrabold text-violet-800" aria-hidden="true">
                    {(selectedBookingRider?.name || 'R').slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700">Delivery conversation</p>
                    <h2 id="delivery-map-title" className="truncate text-lg font-extrabold">
                      Chat with {selectedBookingRider?.name || 'rider'}
                    </h2>
                    <p className="truncate text-[10px] text-slate-500">
                      {[selectedBookingRider?.vehicle || selectedBookingRider?.vehicleType, selectedBookingRider?.zone]
                        .filter(Boolean)
                        .join(' · ') || 'Delivery rider'}
                    </p>
                  </div>
                </div>
              ) : activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider ? (
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedBookingRiderId('')}
                    aria-label="Back to rider list"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-700 hover:bg-slate-100"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-violet-100 text-sm font-extrabold text-violet-800" aria-hidden="true">
                    {(selectedBookingRider.name || 'R').slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700">Rider tracking</p>
                    <h2 id="delivery-map-title" className="truncate text-lg font-extrabold">
                      {selectedBookingRider.name}
                    </h2>
                    <p className="truncate text-[10px] text-slate-500">
                      {[selectedBookingRider.vehicle || selectedBookingRider.vehicleType, selectedBookingRider.zone]
                        .filter(Boolean)
                        .join(' · ') || 'Delivery rider'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-violet-700">
                    {activeDeliveryBookingStep === 'RIDE' ? 'Choose a delivery' : activeDeliveryBookingStep === 'PICKUP' ? 'Confirm your route' : activeDeliveryBookingStep === 'REVIEW' ? 'Delivery details' : activeDeliveryBookingStep === 'SEARCHING' ? 'Finding a rider' : activeDeliveryBookingStep === 'MATCHED' ? 'Rider found' : activeDeliveryBookingStep === 'CHAT' ? 'Delivery chat' : 'Page 3 · Rider directory'}
                  </p>
                  <h2 id="delivery-map-title" className="mt-1 text-lg font-extrabold">
                    {activeDeliveryBookingStep === 'RIDE' ? 'Select your ride' : activeDeliveryBookingStep === 'PICKUP' ? 'Confirm pickup spot' : activeDeliveryBookingStep === 'REVIEW' ? 'Review delivery' : activeDeliveryBookingStep === 'SEARCHING' ? 'Searching nearby riders' : activeDeliveryBookingStep === 'MATCHED' ? bookingAcceptedOffer?.rider?.name || 'Your rider accepted' : activeDeliveryBookingStep === 'CHAT' ? `Message ${bookingAcceptedOffer?.rider?.name || 'your rider'}` : riderDirectoryFilter === 'OUT_FOR_DELIVERY' ? 'Riders out for delivery' : 'All riders'}
                  </h2>
                  {activeDeliveryBookingStep === 'RIDERS' && (
                    <p className="mt-1 text-xs text-slate-500">
                      {ridersOutForDelivery.length} rider{ridersOutForDelivery.length === 1 ? '' : 's'} on active delivery routes
                    </p>
                  )}
                </div>
              )}
              <div className="flex shrink-0 items-center gap-2">
                {isDropLagSendFlow && (
                  <button
                    type="button"
                    onClick={returnToAdminOverview}
                    aria-label="Return to overview"
                    title="Return to overview"
                    className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  >
                    <Home className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                {['RIDERS', 'RIDER_CHAT'].includes(activeDeliveryBookingStep) && selectedBookingRider && (
                  selectedBookingRider.phone ? (
                    <a
                      href={`tel:${selectedBookingRider.phone}`}
                      aria-label={`Call ${selectedBookingRider.name}`}
                      className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    >
                      <Phone className="h-5 w-5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      aria-label="Rider phone number unavailable"
                      className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-400"
                    >
                      <Phone className="h-5 w-5" />
                    </button>
                  )
                )}
                {activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider && (
                  <button
                    type="button"
                    disabled={!selectedRiderChatStop}
                    onClick={() => {
                      if (!selectedRiderChatStop) return;
                      setSelectedRiderChatDeliveryId(selectedRiderChatStop.id);
                      setDeliveryBookingStep('RIDER_CHAT');
                    }}
                    aria-label={selectedRiderChatStop
                      ? `Chat with ${selectedBookingRider.name}`
                      : `Chat unavailable for ${selectedBookingRider.name} without an active delivery`}
                    title={selectedRiderChatStop ? 'Chat with rider' : 'Chat is available for active deliveries'}
                    className="grid h-10 w-10 place-items-center rounded-full bg-violet-700 text-white shadow-sm hover:bg-violet-800 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 disabled:shadow-none"
                  >
                    <MessageSquare className="h-5 w-5" />
                  </button>
                )}
                {['RIDE', 'PICKUP', 'REVIEW'].includes(activeDeliveryBookingStep) && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeliveryMap(false);
                      setShowAddStopModal(true);
                      setMapExpanded(false);
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {isDropLagSendFlow ? 'Edit route' : 'Edit details'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowDeliveryMap(false);
                    setMapExpanded(false);
                  }}
                  aria-label="Close delivery panel"
                  className="rounded-full border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {activeDeliveryBookingStep === 'RIDE' && (
              <>
                <div className="grid gap-2 sm:grid-cols-3">
                  {DELIVERY_TYPES.map(deliveryType => {
                    const selected = newStopForm.requiredVehicleType === deliveryType.vehicleType;
                    return (
                      <button
                        key={deliveryType.vehicleType}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setNewStopForm(previous => ({
                          ...previous,
                          requiredVehicleType: deliveryType.vehicleType
                        }))}
                        className={`flex min-h-20 items-center gap-3 rounded-2xl border p-3 text-left transition-colors ${selected ? 'border-violet-600 bg-violet-50 ring-1 ring-violet-600' : 'border-slate-200 bg-white hover:border-violet-300'}`}
                      >
                        <deliveryType.Icon vehicleType={deliveryType.vehicleType} className="h-10 w-14 shrink-0" style={{ color: deliveryType.color }} />
                        <span className="min-w-0">
                          <span className="block text-sm font-extrabold text-slate-900">{deliveryType.label}</span>
                          <span className="block text-[10px] text-slate-500">{deliveryType.description}</span>
                        </span>
                        {selected && <CheckCircle2 className="ml-auto h-4 w-4 shrink-0 text-violet-700" />}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3">
                  <div className="rounded-2xl bg-slate-50 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Delivery route</p>
                    <p className="mt-1 text-xs font-semibold text-slate-800">{newStopForm.pickupAddress}</p>
                    <ol className="mt-2 space-y-2">
                      {deliveryAddresses.map((destination, index) => (
                        <li key={destination.id} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs">
                          <p className="font-bold text-slate-700">Drop-off {index + 1}</p>
                          <p className="mt-1 text-slate-600">Receiver: {destination.name || 'Not provided'}</p>
                          <p className="text-slate-600">Phone: {destination.receiverPhone || 'Not provided'}</p>
                          <p className="mt-1 break-words font-semibold text-slate-800">
                            {destination.address || 'Address not selected'}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={openManualDeliveryForm}
                    disabled={creatingDelivery || (deliveryAddresses.length >= MAX_DELIVERY_ADDRESSES
                      && deliveryAddresses.every(destination =>
                        destination.address.trim()
                        && Number.isFinite(destination.lat)
                        && Number.isFinite(destination.lng)))}
                    className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:order-2"
                  >
                    Add Stop Manually
                  </button>
                  <button
                    type="button"
                    disabled={!newStopForm.requiredVehicleType}
                    onClick={() => {
                      setDeliveryOfferError('');
                      setDeliveryBookingStep('PICKUP');
                      setDeliveryBookingSheetExpanded(true);
                    }}
                    className="flex-1 rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Select ride
                  </button>
                </div>
              </>
            )}

            {activeDeliveryBookingStep === 'PICKUP' && (
              <>
                <div className="rounded-2xl border border-slate-200 bg-white p-3">
                  <div className="flex gap-3">
                    <div className="flex flex-col items-center pt-1">
                      <span className="h-3 w-3 rounded-full border-[3px] border-violet-700" />
                      <span className="my-1 h-8 border-l-2 border-dashed border-slate-300" />
                      <span className="h-3 w-3 rounded-sm bg-orange-500" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Pickup</p>
                        <p className="break-words text-sm font-bold text-slate-900">{newStopForm.pickupAddress}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Drop-off addresses ({deliveryAddresses.length})
                        </p>
                        <ol className="mt-2 space-y-2">
                          {deliveryAddresses.map((destination, index) => (
                            <li key={destination.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                                Drop-off {index + 1}
                              </p>
                              <p className="mt-1 break-words text-sm font-bold text-slate-900">
                                {destination.address || 'Address not selected'}
                              </p>
                              {!isDropLagSendFlow && (
                                <>
                                  <p className="mt-1 text-xs text-slate-600">
                                    Receiver: {destination.name || 'Not provided'}
                                  </p>
                                  <p className="text-xs text-slate-600">
                                    Phone: {destination.receiverPhone || 'Not provided'}
                                  </p>
                                </>
                              )}
                            </li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-2xl bg-slate-50 p-3">
                  <div className="flex items-center gap-3">
                    {selectedDeliveryType?.image && (
                      <img
                        src={selectedDeliveryType.image}
                        alt=""
                        aria-hidden="true"
                        className="h-12 w-16 shrink-0 object-contain"
                      />
                    )}
                    <div>
                    <p className="text-xs font-extrabold text-slate-900">
                      {DELIVERY_TYPES.find(item => item.vehicleType === newStopForm.requiredVehicleType)?.label || 'Delivery'}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {isDropLagSendFlow ? 'Selected delivery type' : `${newStopForm.packages} package(s) for the trip`}
                    </p>
                    </div>
                  </div>
                </div>
                {deliveryOfferError && (
                  <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-semibold text-rose-700">
                    {deliveryOfferError}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDropLagSendFlow) {
                        setShowDeliveryMap(false);
                        setShowDeliveryTypePicker(true);
                        setMapExpanded(false);
                      } else {
                        setDeliveryBookingStep('RIDE');
                      }
                    }}
                    className="rounded-xl border border-slate-300 px-3 py-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Back
                  </button>
                  {!isDropLagSendFlow && (
                    <button
                      type="button"
                      onClick={openManualDeliveryForm}
                      disabled={creatingDelivery || (deliveryAddresses.length >= MAX_DELIVERY_ADDRESSES
                        && deliveryAddresses.every(destination =>
                          destination.address.trim()
                          && Number.isFinite(destination.lat)
                          && Number.isFinite(destination.lng)))}
                      className="rounded-xl border border-slate-300 px-3 py-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Add Stop Manually
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isDropLagSendFlow) {
                        setDeliveryOfferError('');
                        setDeliveryBookingStep('REVIEW');
                      } else {
                        void createDeliveryStop(true);
                      }
                    }}
                    disabled={creatingDelivery
                      || !Number.isFinite(newStopForm.pickupLat)
                      || !Number.isFinite(newStopForm.pickupLng)
                      || deliveryAddresses.length === 0
                      || deliveryAddresses.some(destination =>
                        !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng))}
                    className="min-w-32 flex-1 rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creatingDelivery
                      ? 'Please wait…'
                      : isDropLagSendFlow ? 'Continue' : 'Confirm pickup'}
                  </button>
                </div>
              </>
            )}

            {activeDeliveryBookingStep === 'REVIEW' && (
              <div className="customer-send-review">
                <section className="customer-send-review-card" aria-label="Delivery route">
                  <div className="customer-send-review-heading">
                    <h3>Route</h3>
                    <span>{dropLagDeliveryMode === 'SEND' ? 'DropLag Send' : 'DropLag Receive'}</span>
                  </div>
                  <div className="customer-send-review-route">
                    <span className="customer-route-indicator customer-route-indicator-pickup" aria-hidden="true" />
                    <div>
                      <span>Pickup</span>
                      <strong>{newStopForm.pickupAddress || 'Pickup address'}</strong>
                    </div>
                  </div>
                  {deliveryAddresses.map((destination, index) => (
                    <div className="customer-send-review-route" key={destination.id}>
                      <span className="customer-route-indicator customer-route-indicator-dropoff" aria-hidden="true" />
                      <div>
                        <span>{deliveryAddresses.length > 1 ? `Delivery ${index + 1}` : 'Delivery address'}</span>
                        <strong>{destination.address || 'Delivery address'}</strong>
                      </div>
                    </div>
                  ))}
                </section>

                <section className="customer-send-review-card" aria-label="Delivery type">
                  <div className="customer-send-review-vehicle">
                    {selectedDeliveryType?.image && (
                      <img src={selectedDeliveryType.image} alt="" aria-hidden="true" />
                    )}
                    <div>
                      <span>Delivery type</span>
                      <strong>{selectedDeliveryType?.label || 'Choose a courier'}</strong>
                      <small>No delivery price is shown at this stage.</small>
                    </div>
                  </div>
                </section>

                <section className="customer-send-review-card" aria-label="Recipient details">
                  <h3>Receiver</h3>
                  {deliveryAddresses.map((destination, index) => (
                    <div className="customer-send-review-recipient" key={destination.id}>
                      {deliveryAddresses.length > 1 && <h4>Delivery {index + 1}</h4>}
                      <label>
                        <span>Name</span>
                        <input
                          type="text"
                          autoComplete="name"
                          value={destination.name}
                          onChange={event => updateDeliveryProfile(destination.id, 'name', event.target.value)}
                          placeholder="Receiver name"
                          className="customer-send-review-input"
                        />
                      </label>
                      <label>
                        <span>Phone number <b>(required)</b></span>
                        <input
                          type="tel"
                          autoComplete="tel"
                          value={destination.receiverPhone}
                          onChange={event => updateDeliveryProfile(destination.id, 'receiverPhone', event.target.value)}
                          placeholder="e.g. +234 801 234 5678"
                          className="customer-send-review-input"
                        />
                      </label>
                      <label>
                        <span>Email <b>(optional)</b></span>
                        <input
                          type="email"
                          autoComplete="email"
                          value={destination.receiverEmail || ''}
                          onChange={event => updateDeliveryProfile(destination.id, 'receiverEmail', event.target.value)}
                          placeholder="recipient@example.com"
                          className="customer-send-review-input"
                        />
                      </label>
                    </div>
                  ))}
                </section>

                <section className="customer-send-review-requirements">
                  <h3>Check requirements</h3>
                  <p>Pack the item securely and make sure it is suitable for the selected courier.</p>
                  <label>
                    <span>What are you sending? <b>(optional)</b></span>
                    <input
                      type="text"
                      value={newStopForm.packageDescription}
                      onChange={event => setNewStopForm(previous => ({
                        ...previous,
                        packageDescription: event.target.value
                      }))}
                      placeholder="Brief item description"
                      className="customer-send-review-input"
                    />
                  </label>
                </section>

                {deliveryOfferError && (
                  <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    {deliveryOfferError}
                  </p>
                )}

                <div className="customer-send-review-actions">
                  <button
                    type="button"
                    onClick={() => setDeliveryBookingStep('PICKUP')}
                    className="customer-send-review-back"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => void createDeliveryStop(true)}
                    disabled={creatingDelivery}
                    className="customer-route-search-button"
                  >
                    {creatingDelivery ? 'Confirming delivery…' : 'Confirm delivery'}
                  </button>
                </div>
              </div>
            )}

            {activeDeliveryBookingStep === 'SEARCHING' && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-violet-50 p-5 text-center">
                  <div className="relative mx-auto mb-3 grid h-16 w-16 place-items-center">
                    <span className="absolute inset-0 animate-ping rounded-full bg-violet-200 opacity-70" />
                    <span className="relative grid h-14 w-14 place-items-center rounded-full bg-violet-700 text-white">
                      <Truck className="h-7 w-7" />
                    </span>
                  </div>
                  <p className="text-base font-extrabold text-slate-900">
                    {bookingAcceptedOffer ? 'Rider found' : 'Looking for a nearby rider'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {deliverySearchFeedback?.stopId === deliveryBookingStopId
                      ? deliverySearchFeedback.message
                      : `Sending your delivery request near ${bookingStop?.pickupAddress || newStopForm.pickupAddress}.`}
                  </p>
                  {deliverySearchFeedback?.stopId === deliveryBookingStopId
                    && deliverySearchFeedback.state === 'waiting' && (
                    <p role="status" className="mt-3 text-sm font-bold text-violet-800">
                      {`Searching again in ${Math.floor(riderSearchCountdownSeconds / 60)}:${String(riderSearchCountdownSeconds % 60).padStart(2, '0')}`}
                    </p>
                  )}
                </div>
                {deliverySearchFeedback?.stopId === deliveryBookingStopId
                  && deliverySearchFeedback.state === 'waiting' && (
                  <button
                    type="button"
                    onClick={pauseRiderSearch}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Pause rider search
                  </button>
                )}
                {deliverySearchFeedback?.stopId === deliveryBookingStopId && deliverySearchFeedback.state === 'error' && bookingStop && (
                  <button
                    type="button"
                    disabled={creatingDelivery}
                    onClick={() => requestRidersForStop(bookingStop)}
                    className="w-full rounded-xl border border-violet-200 px-4 py-3 text-sm font-bold text-violet-800 hover:bg-violet-50 disabled:opacity-50"
                  >
                    Retry rider search
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBookingRiderId('');
                    if (deliverySearchFeedback?.state === 'waiting') {
                      pauseRiderSearch();
                    } else {
                      setDeliveryBookingStep('RIDERS');
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  {deliverySearchFeedback?.state === 'waiting'
                    ? 'Choose a rider manually'
                    : 'View rider list'}
                </button>
              </div>
            )}

            {activeDeliveryBookingStep === 'MATCHED' && (
              isDropLagSendFlow ? (
                <div className="customer-matched-tracking">
                  <section className="customer-send-review-card">
                    <p className="customer-matched-status">Courier contacted</p>
                    <p className="customer-matched-description">Your courier accepted the delivery and is preparing for pickup.</p>
                    <div className="customer-matched-rider">
                      <span className="customer-matched-avatar" aria-hidden="true">
                        {(bookingAcceptedOffer?.rider?.name || 'R').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <strong>{bookingAcceptedOffer?.rider?.name || 'Your courier'}</strong>
                        <span>
                          {[bookingAcceptedOffer?.rider?.vehicle, bookingAcceptedOffer?.rider?.zone]
                            .filter(Boolean)
                            .join(' · ') || 'DropLag courier'}
                        </span>
                      </div>
                      {bookingAcceptedOffer?.rider?.phone ? (
                        <a
                          href={`tel:${bookingAcceptedOffer.rider.phone}`}
                          aria-label={`Call ${bookingAcceptedOffer.rider.name}`}
                          className="customer-matched-call"
                        >
                          <Phone className="h-5 w-5" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="customer-matched-call is-disabled" aria-label="Courier phone unavailable">
                          <Phone className="h-5 w-5" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                    <div className="customer-matched-actions">
                      <button
                        type="button"
                        onClick={() => {
                          const riderId = bookingAcceptedOffer?.rider?.id;
                          if (!riderId || !bookingStop) return;
                          setSelectedBookingRiderId(riderId);
                          setSelectedRiderChatDeliveryId(bookingStop.id);
                          setDeliveryBookingStep('RIDER_CHAT');
                        }}
                        disabled={!bookingAcceptedOffer?.rider?.id || !bookingStop}
                      >
                        <MessageSquare className="h-5 w-5" aria-hidden="true" />
                        Message courier
                      </button>
                      <button
                        type="button"
                        className="customer-matched-cancel"
                        onClick={() => {
                          setCancelRiderReason('');
                          setCancelRiderStage('CONFIRM');
                        }}
                        disabled={!bookingStop?.assignedDriverId || cancellingBookingRider}
                      >
                        Cancel rider
                      </button>
                    </div>
                  </section>

                  <section className="customer-send-review-card">
                    <div className="customer-send-review-heading">
                      <h3>Route</h3>
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeliveryMap(false);
                          setShowAddStopModal(true);
                          setMapExpanded(false);
                        }}
                      >
                        Edit
                      </button>
                    </div>
                    <div className="customer-send-review-route">
                      <span className="customer-route-indicator customer-route-indicator-pickup" aria-hidden="true" />
                      <div>
                        <span>Pickup</span>
                        <strong>{bookingStop?.pickupAddress || newStopForm.pickupAddress}</strong>
                      </div>
                    </div>
                    {(isDropLagSendFlow ? deliveryAddresses : [{ address: bookingStop?.address }])
                      .map((destination, index) => (
                        <div className="customer-send-review-route" key={destination.id || `delivery-${index}`}>
                          <span className="customer-route-indicator customer-route-indicator-dropoff" aria-hidden="true" />
                          <div>
                            <span>{deliveryAddresses.length > 1 ? `Delivery ${index + 1}` : 'Delivery address'}</span>
                            <strong>{destination.address || bookingStop?.address || 'Delivery address'}</strong>
                          </div>
                        </div>
                      ))}
                  </section>

                  <section className="customer-send-review-card customer-matched-category">
                    {selectedDeliveryType?.image && (
                      <img src={selectedDeliveryType.image} alt="" aria-hidden="true" />
                    )}
                    <div>
                      <span>Delivery type</span>
                      <strong>{selectedDeliveryType?.label || bookingStop?.requiredVehicleType || 'Delivery'}</strong>
                    </div>
                  </section>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <div className="flex items-center gap-3">
                      <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-emerald-100 text-lg font-extrabold text-emerald-800">
                        {(bookingAcceptedOffer?.rider?.name || 'R').slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-base font-extrabold text-slate-900">{bookingAcceptedOffer?.rider?.name || 'Rider accepted'}</p>
                        <p className="text-xs text-slate-600">
                          {[bookingAcceptedOffer?.rider?.vehicle, bookingAcceptedOffer?.rider?.zone].filter(Boolean).join(' · ') || 'Your rider is preparing for pickup'}
                        </p>
                        <p className="mt-1 text-[10px] font-bold text-emerald-800">Accepted your delivery request</p>
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-slate-600">{bookingStop?.pickupAddress || 'Pickup'} → {bookingStop?.address || 'Drop-off'}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!bookingAcceptedOffer?.rider?.id || !bookingStop) return;
                        setSelectedBookingRiderId(bookingAcceptedOffer.rider.id);
                        setSelectedRiderChatDeliveryId(bookingStop.id);
                        setDeliveryBookingStep('RIDER_CHAT');
                      }}
                      className="flex-1 rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-violet-800"
                    >
                      <MessageSquare className="mr-2 inline h-4 w-4" />Message rider
                    </button>
                    <a
                      href={bookingAcceptedOffer?.rider?.phone ? `tel:${bookingAcceptedOffer.rider.phone}` : undefined}
                      aria-disabled={!bookingAcceptedOffer?.rider?.phone}
                      className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-center text-sm font-extrabold text-slate-800 hover:bg-slate-50"
                    >
                      <Phone className="mr-2 inline h-4 w-4" />Call rider
                    </a>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBookingRiderId('');
                      setDeliveryBookingStep('RIDERS');
                    }}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    See all riders
                  </button>
                </div>
              )
            )}

            {activeDeliveryBookingStep === 'CHAT' && (
              <div className="space-y-3">
                {bookingStop && bookingAcceptedOffer?.rider?.id ? (
                  <DeliveryChatPanel
                    key={bookingStop.id}
                    deliveryId={bookingStop.id}
                    currentUserId={currentUser.id}
                    request={apiRequest}
                    autoOpen
                    conversationTitle={`Chat with ${bookingAcceptedOffer.rider.name}`}
                  />
                ) : (
                  <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Chat becomes available when a rider accepts the delivery.</p>
                )}
                <button
                  type="button"
                  onClick={() => setDeliveryBookingStep('MATCHED')}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Back to rider
                </button>
              </div>
            )}

            {activeDeliveryBookingStep === 'RIDER_CHAT' && (
              <div className="delivery-rider-chat-stage">
                {selectedBookingRider && selectedRiderChatStop ? (
                  <DeliveryChatPanel
                    key={`${selectedBookingRider.id}-${selectedRiderChatStop.id}`}
                    deliveryId={selectedRiderChatStop.id}
                    currentUserId={currentUser.id}
                    request={apiRequest}
                    autoOpen
                    fullPage
                    conversationTitle={`Chat with ${selectedBookingRider.name}`}
                  />
                ) : (
                  <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                    Chat is available when the rider has an active delivery conversation.
                  </p>
                )}
              </div>
            )}

            {activeDeliveryBookingStep === 'RIDERS' && selectedBookingRider && (
              <div className="delivery-rider-profile-layout">
                <div className="delivery-rider-map">
                  <FleetMap
                    center={selectedBookingRiderMapCenter}
                    currentLocation={null}
                    followDriverLocation={selectedBookingRiderIsLive}
                    drivers={selectedBookingRiderHasLocation ? [selectedBookingRider] : []}
                    stops={selectedBookingRider.allDeliveryStops}
                    now={clockNow}
                    selectedDriverId={selectedBookingRider.id}
                    selectedStopId={selectedBookingRiderMapStopId}
                    onDriverSelect={selectDriverToTrack}
                    onStopSelect={setSelectedStopId}
                  />
                  <div className="delivery-rider-live-badge">
                    <span className={selectedBookingRiderIsLive ? 'is-live' : ''} />
                    {selectedBookingRiderIsLive ? 'Live tracking' : selectedBookingRiderHasLocation ? 'Last known location' : 'Location unavailable'}
                  </div>
                  {!selectedBookingRiderHasLocation && (
                    <div className="delivery-rider-map-notice">
                      This rider has not shared a location yet.
                    </div>
                  )}
                </div>

                <div className="delivery-rider-profile-details">
                  <div className="flex items-center justify-between gap-3">
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                      selectedBookingRider.isOutForDelivery
                        ? 'bg-amber-100 text-amber-800'
                        : selectedBookingRider.isAvailable
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                    }`}>
                      {selectedBookingRider.isOutForDelivery
                        ? 'On delivery'
                        : selectedBookingRider.isAvailable ? 'Available' : 'Unavailable'}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {selectedBookingRider.allDeliveryStops?.length || 0} {(selectedBookingRider.allDeliveryStops?.length || 0) === 1 ? 'route' : 'routes'}
                    </span>
                  </div>

                  <div className="delivery-rider-tracking-summary">
                    <div>
                      <span>Distance to pickup</span>
                      <strong>
                        {selectedBookingRider.distanceKm == null
                          ? 'Unavailable'
                          : `${selectedBookingRider.distanceKm.toFixed(1)} km`}
                      </strong>
                    </div>
                    <div>
                      <span>Location update</span>
                      <strong>
                        {Number.isFinite(selectedBookingRiderLocationTimestamp)
                          ? new Date(selectedBookingRiderLocationTimestamp).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit'
                          })
                          : 'Not shared'}
                      </strong>
                    </div>
                  </div>

                  {selectedBookingRider.allDeliveryStops.length > 0 ? (
                    <section className="mt-5">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <h3 className="text-sm font-extrabold text-slate-900">Ride history</h3>
                        <span className="text-xs font-semibold text-slate-500">
                          {selectedBookingRider.allDeliveryStops.length} total
                        </span>
                      </div>
                      <ol className="space-y-2">
                        {selectedBookingRider.allDeliveryStops.map((stop, index) => (
                          <li key={stop.id}>
                            <button
                              type="button"
                              aria-pressed={selectedBookingRiderMapStopId === stop.id}
                              onClick={() => {
                                setSelectedBookingRiderRouteStopId(stop.id);
                                setSelectedStopId(stop.id);
                                if (currentUser.role === 'ADMIN' && stop.deliveryVerificationRequired
                                  && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(
                                    String(stop.dispatchStatus || stop.status || '').toUpperCase()
                                  )) {
                                  void retrieveDeliveryVerificationCode(stop.id);
                                }
                              }}
                              className={`flex w-full gap-3 rounded-xl p-3 text-left ${
                                selectedBookingRiderMapStopId === stop.id
                                  ? 'bg-violet-100 ring-1 ring-violet-300'
                                  : 'bg-slate-50 hover:bg-violet-50'
                              }`}
                            >
                            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-xs font-extrabold text-violet-800">
                              {stop.routeSequence ?? stop.routeOrder ?? index + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {stop.name || `Delivery ${index + 1}`}
                              </p>
                              <p className="mt-1 text-[11px] leading-snug text-slate-600">
                                {stop.address || 'Drop-off address unavailable'}
                              </p>
                              <p className="mt-1 text-[10px] font-semibold text-violet-700">
                                {String(stop.dispatchStatus || stop.status || 'IN_PROGRESS').replaceAll('_', ' ')}
                              </p>
                            </div>
                            <MapPin className="h-4 w-4 shrink-0 text-violet-700" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ol>
                      {currentUser.role === 'ADMIN'
                        && selectedBookingRiderRouteStop?.deliveryVerificationRequired
                        && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(
                          String(selectedBookingRiderRouteStop.dispatchStatus
                            || selectedBookingRiderRouteStop.status
                            || '').toUpperCase()
                        ) && (
                          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3" aria-live="polite">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs font-bold text-amber-900">Recipient verification code</span>
                              {deliveryVerificationCodes[selectedBookingRiderRouteStop.id]?.code && (
                                <span className="inline-flex items-center gap-2">
                                  <code className="inline-flex min-w-[4.5rem] items-center justify-center rounded-md border border-amber-300 bg-amber-100 px-3 py-1.5 font-mono text-xl font-black tracking-[0.3em] text-amber-950 shadow-sm">
                                    {deliveryVerificationCodes[selectedBookingRiderRouteStop.id].code}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(
                                          deliveryVerificationCodes[selectedBookingRiderRouteStop.id].code
                                        );
                                        setDeliveryCodeCopiedId(selectedBookingRiderRouteStop.id);
                                      } catch (error) {
                                        console.error('Could not copy recipient delivery code:', error);
                                        setDeliveryCodeLookupState(previous => ({
                                          ...previous,
                                          [selectedBookingRiderRouteStop.id]: {
                                            loading: false,
                                            error: 'Could not copy automatically. Select and copy the code manually.'
                                          }
                                        }));
                                      }
                                    }}
                                    className="rounded border border-amber-300 px-2 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                                  >
                                    {deliveryCodeCopiedId === selectedBookingRiderRouteStop.id ? 'Copied' : 'Copy'}
                                  </button>
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-[10px] text-amber-800">
                              Share this code privately with the recipient. The rider needs it to confirm delivery.
                            </p>
                            {deliveryCodeLookupState[selectedBookingRiderRouteStop.id]?.loading && (
                              <p className="mt-2 text-[10px] text-amber-800">Loading code…</p>
                            )}
                            {deliveryCodeLookupState[selectedBookingRiderRouteStop.id]?.error && (
                              <p className="mt-2 text-[10px] text-rose-700">
                                {deliveryCodeLookupState[selectedBookingRiderRouteStop.id].error}
                              </p>
                            )}
                            {!deliveryVerificationCodes[selectedBookingRiderRouteStop.id]?.code
                              && !deliveryCodeLookupState[selectedBookingRiderRouteStop.id]?.loading
                              && (
                                <button
                                  type="button"
                                  disabled={verificationCodeIssuingId === selectedBookingRiderRouteStop.id}
                                  onClick={async () => {
                                    try {
                                      await issueDeliveryVerificationCode(selectedBookingRiderRouteStop.id);
                                      setDeliveryCodeLookupState(previous => ({
                                        ...previous,
                                        [selectedBookingRiderRouteStop.id]: { loading: false, error: '' }
                                      }));
                                    } catch (error) {
                                      console.error('Could not generate recipient delivery code:', error);
                                      setDeliveryCodeLookupState(previous => ({
                                        ...previous,
                                        [selectedBookingRiderRouteStop.id]: {
                                          loading: false,
                                          error: error.message
                                        }
                                      }));
                                    }
                                  }}
                                  className="mt-2 rounded-lg bg-amber-700 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-amber-800 disabled:opacity-50"
                                >
                                  {verificationCodeIssuingId === selectedBookingRiderRouteStop.id
                                    ? 'Generating…'
                                    : 'Generate new code'}
                                </button>
                              )}
                          </div>
                        )}
                    </section>
                  ) : (
                    <p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                      No rides are assigned to this rider yet.
                    </p>
                  )}

                  {bookingStop && selectedBookingRider.isAvailable
                    && (Number(selectedBookingRider.pendingOfferCount) || 0) < MAX_PENDING_RIDER_OFFERS && (
                    <button
                      type="button"
                      onClick={() => requestRidersForStop(bookingStop, selectedBookingRider.id)}
                      className="mt-4 w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white hover:bg-violet-800"
                    >
                      {selectedBookingRider.activeDeliveryCount >= MAX_ACTIVE_RIDER_DELIVERIES
                        ? 'Queue delivery offer'
                        : 'Send delivery offer'}
                    </button>
                  )}
                  {bookingStop && !selectedBookingRider.isAvailable && (
                    <p className="mt-4 text-xs text-slate-500">
                      This rider is currently unavailable for new delivery offers.
                    </p>
                  )}
                  {bookingStop && selectedBookingRider.activeDeliveryCount >= MAX_ACTIVE_RIDER_DELIVERIES && (
                    <p className="mt-4 text-xs text-slate-500">
                      This rider is at the {MAX_ACTIVE_RIDER_DELIVERIES}-delivery limit. The offer will stay pending and can be accepted when a slot opens.
                    </p>
                  )}
                  {bookingStop && (Number(selectedBookingRider.pendingOfferCount) || 0) >= MAX_PENDING_RIDER_OFFERS && (
                    <p className="mt-4 text-xs text-slate-500">
                      This rider already has two pending offers. Try again after one is accepted, declined, or removed.
                    </p>
                  )}
                </div>
              </div>
            )}

            {activeDeliveryBookingStep === 'RIDERS' && !selectedBookingRider && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-500">Search results update from the riders’ latest shared locations.</p>
                  <button
                    type="button"
                    disabled={isRefreshingMarketplace || !marketplaceQueryString || isPreviewSession}
                    onClick={() => {
                      setIsRefreshingMarketplace(true);
                      setMarketplaceRefreshNonce(value => value + 1);
                    }}
                    className="shrink-0 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-violet-800 hover:bg-violet-50 disabled:opacity-50"
                  >
                    {isRefreshingMarketplace ? 'Searching…' : 'Search again'}
                  </button>
                </div>
                <div className="grid grid-cols-3 rounded-xl bg-slate-100 p-1" role="group" aria-label="Filter rider list">
                  <button
                    type="button"
                    aria-pressed={riderDirectoryFilter === 'AVAILABLE'}
                    onClick={() => setRiderDirectoryFilter('AVAILABLE')}
                    className={`rounded-lg px-1 py-2 text-[10px] font-bold ${
                      riderDirectoryFilter === 'AVAILABLE'
                        ? 'bg-white text-violet-800 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Available ({availableBookingRiders.length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={riderDirectoryFilter === 'OUT_FOR_DELIVERY'}
                    onClick={() => setRiderDirectoryFilter('OUT_FOR_DELIVERY')}
                    className={`rounded-lg px-1 py-2 text-[10px] font-bold ${
                      riderDirectoryFilter === 'OUT_FOR_DELIVERY'
                        ? 'bg-white text-violet-800 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Out for delivery ({ridersOutForDelivery.length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={riderDirectoryFilter === 'ALL'}
                    onClick={() => setRiderDirectoryFilter('ALL')}
                    className={`rounded-lg px-1 py-2 text-[10px] font-bold ${
                      riderDirectoryFilter === 'ALL'
                        ? 'bg-white text-violet-800 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    All riders ({bookingRiderSummaries.length})
                  </button>
                </div>
                {visibleBookingRiders.length === 0 && (
                  <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
                    {riderDirectoryFilter === 'AVAILABLE'
                      ? 'No fresh, available riders are nearby. Search again to check their latest locations, or view All riders.'
                      : riderDirectoryFilter === 'OUT_FOR_DELIVERY'
                        ? 'No riders are currently out on active deliveries. Check All riders to view the rider roster.'
                        : 'No rider profiles are available yet.'}
                  </p>
                )}
                {visibleBookingRiders.map(rider => (
                  <button
                    key={rider.id}
                    type="button"
                    onClick={() => {
                      setSelectedBookingRiderRouteStopId('');
                      setSelectedBookingRiderId(rider.id);
                      const firstActiveStop = rider.activeDeliveryStops[0];
                      if (currentUser.role === 'ADMIN' && firstActiveStop?.deliveryVerificationRequired) {
                        void retrieveDeliveryVerificationCode(firstActiveStop.id);
                      }
                    }}
                    className="flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-left hover:border-violet-300 hover:bg-violet-50"
                  >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-violet-100 font-extrabold text-violet-800">
                      {(rider.name || 'R').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-slate-900">{rider.name}</span>
                      <span className="block truncate text-[10px] text-slate-500">{rider.vehicle || rider.vehicleType || 'Delivery rider'}{rider.zone ? ` · ${rider.zone}` : ''}</span>
                      <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[9px] font-bold ${
                        rider.isOutForDelivery
                          ? 'bg-amber-100 text-amber-800'
                          : rider.isAvailable
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                      }`}>
                        {rider.isOutForDelivery
                          ? `${rider.activeDeliveryCount} active ${rider.activeDeliveryCount === 1 ? 'delivery' : 'deliveries'}`
                          : rider.isAvailable ? 'Available' : 'Not available'}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-xs font-bold text-slate-800">
                        {rider.distanceKm == null ? '—' : `${rider.distanceKm.toFixed(1)} km`}
                      </span>
                      <span className="block text-[9px] text-slate-500">to nearest search point</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setDeliveryBookingStep(bookingAcceptedOffer ? 'MATCHED' : 'SEARCHING')}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Back to delivery
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {cancelRiderStage && isDropLagSendFlow && createPortal(
        <div
          className="customer-cancel-backdrop"
          role="presentation"
          onMouseDown={event => {
            if (event.target === event.currentTarget && !cancellingBookingRider) {
              setCancelRiderStage('');
            }
          }}
        >
          <section
            className={`customer-cancel-dialog ${cancelRiderStage === 'REASON' ? 'is-reasons' : 'is-confirm'}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-cancel-title"
            onMouseDown={event => event.stopPropagation()}
          >
            {cancelRiderStage === 'CONFIRM' ? (
              <>
                <button
                  type="button"
                  className="customer-cancel-close"
                  onClick={() => setCancelRiderStage('')}
                  aria-label="Close cancellation confirmation"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="customer-cancel-illustration" aria-hidden="true">
                  <Truck className="h-12 w-12" />
                  <XCircle className="customer-cancel-illustration-mark h-10 w-10" />
                </span>
                <h2 id="customer-cancel-title">Courier is on the way</h2>
                <p>Do you really want to cancel this delivery?</p>
                <button
                  type="button"
                  className="customer-cancel-primary"
                  onClick={() => {
                    setAssignmentActionError('');
                    setCancelRiderReason('');
                    setCancelRiderStage('REASON');
                  }}
                >
                  Cancel delivery
                </button>
                <button
                  type="button"
                  className="customer-cancel-secondary"
                  onClick={() => setCancelRiderStage('')}
                >
                  Wait for courier
                </button>
              </>
            ) : (
              <>
                <header className="customer-cancel-reason-header">
                  <button
                    type="button"
                    onClick={() => setCancelRiderStage('')}
                    aria-label="Close cancellation reasons"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <h2 id="customer-cancel-title">What went wrong?</h2>
                </header>
                <div className="customer-cancel-reasons">
                  {DELIVERY_CANCELLATION_REASONS.map(reason => (
                    <label className="customer-cancel-reason" key={reason}>
                      <span>{reason}</span>
                      <input
                        type="radio"
                        name="delivery-cancellation-reason"
                        value={reason}
                        checked={cancelRiderReason === reason}
                        onChange={() => setCancelRiderReason(reason)}
                      />
                      {reason === 'Other' && <ChevronRight className="h-5 w-5" aria-hidden="true" />}
                    </label>
                  ))}
                  {cancelRiderReason === 'Other' && (
                    <label className="customer-cancel-other">
                      <span>Tell us more <small>(optional)</small></span>
                      <textarea
                        rows={3}
                        placeholder="Share a little more about the issue"
                        aria-label="Additional cancellation details"
                      />
                    </label>
                  )}
                  {assignmentActionError && (
                    <p className="customer-cancel-error" role="alert">{assignmentActionError}</p>
                  )}
                </div>
                <footer className="customer-cancel-footer">
                  <button
                    type="button"
                    className="customer-cancel-done"
                    onClick={() => void finishDropLagCancellation()}
                    disabled={!cancelRiderReason || cancellingBookingRider}
                  >
                    {cancellingBookingRider ? 'Cancelling…' : 'Done'}
                  </button>
                </footer>
              </>
            )}
          </section>
        </div>,
        document.body
      )}

      {showSendReceiveModal && currentUser.role === 'ADMIN' && (
        <section
          className="customer-send-receive-home"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drop-lag-send-title"
        >
          <header className="customer-send-receive-header">
            <div>
              <span>DropLag</span>
              <h2 id="drop-lag-send-title">DropLag Send</h2>
            </div>
            <button type="button" onClick={returnToAdminOverview} aria-label="Return to overview">
              <Home className="h-5 w-5" aria-hidden="true" />
            </button>
          </header>
          <main className="customer-send-receive-content">
            <h3>Do you want to send or receive items?</h3>
            <div className="customer-send-receive-options">
              <button type="button" onClick={() => startDropLagDelivery('SEND')}>
                <span className="customer-send-receive-icon">
                  <img
                    src="https://res.cloudinary.com/djfkcfltf/image/upload/c_limit,w_512,h_400,f_auto,q_auto:best/v1796395047/Wings_of_Swift_Delivery_iltjmm.png"
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    fetchPriority="high"
                  />
                </span>
                <strong>Send</strong>
                <span>Send an item from a pickup location</span>
              </button>
              <button type="button" onClick={() => startDropLagDelivery('RECEIVE')}>
                <span className="customer-send-receive-icon">
                  <img
                    src="https://res.cloudinary.com/djfkcfltf/image/upload/c_limit,w_512,h_400,f_auto,q_auto:best/v1796395044/Hands_Presenting_a_Shipping_Box_a4sbsm.png"
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    fetchPriority="high"
                  />
                </span>
                <strong>Receive</strong>
                <span>Arrange a pickup and receive an item</span>
              </button>
            </div>
          </main>
        </section>
      )}

      {/* --- BUSINESS DELIVERY HOME --- */}
      {currentUser.role === 'ADMIN' && showDeliveryTypePicker && (
        isDropLagSendFlow ? (
          <section
            className="customer-booking-home customer-flow-vehicle-picker"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delivery-type-picker-title"
          >
            <header className="customer-flow-header">
              <button
                type="button"
                onClick={() => {
                  setShowDeliveryTypePicker(false);
                  setShowAddStopModal(true);
                }}
                aria-label="Back to route"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <h2>Choose delivery type</h2>
              <button type="button" onClick={returnToAdminOverview} aria-label="Return to overview">
                <Home className="h-5 w-5" aria-hidden="true" />
              </button>
            </header>
            <main className="customer-booking-content">
              <h3 id="delivery-type-picker-title" className="customer-flow-step-title">
                Choose the courier for your {dropLagDeliveryMode === 'SEND' ? 'delivery' : 'pickup'}
              </h3>
              <div className="customer-booking-vehicles">
                {['MOTORCYCLE', 'CAR', 'BICYCLE'].map(vehicleType => {
                  const deliveryType = DELIVERY_TYPES.find(item => item.vehicleType === vehicleType);
                  const selected = newStopForm.requiredVehicleType === vehicleType;
                  return (
                    <button
                      key={deliveryType.vehicleType}
                      type="button"
                      onClick={() => selectDeliveryType(vehicleType)}
                      aria-pressed={selected}
                      aria-label={`${deliveryType.label} delivery`}
                      className={`customer-booking-vehicle-card ${selected ? 'is-selected' : ''}`}
                    >
                      <span className="customer-booking-vehicle-icon">
                        {deliveryType.image ? (
                          <img
                            src={deliveryType.image}
                            alt=""
                            aria-hidden="true"
                            className="customer-booking-vehicle-image"
                            draggable="false"
                          />
                        ) : (
                          <deliveryType.Icon
                            vehicleType={vehicleType}
                            className="h-[74px] w-[100px]"
                            style={{ color: deliveryType.color }}
                          />
                        )}
                      </span>
                      <span className="customer-booking-vehicle-label">{deliveryType.label}</span>
                      <span className="customer-booking-vehicle-description">{deliveryType.description}</span>
                    </button>
                  );
                })}
              </div>
            </main>
            <footer className="customer-route-entry-footer">
              <button
                type="button"
                onClick={continueDropLagRideSelection}
                disabled={!newStopForm.requiredVehicleType}
                className="customer-route-search-button"
              >
                Continue
              </button>
            </footer>
          </section>
        ) : (
        <div
          className="customer-booking-home"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delivery-type-picker-title"
        >
          <main className="customer-booking-content">
            <h2
              id="delivery-type-picker-title"
              className="customer-booking-title"
            >
              Let&apos;s get you on your way.
            </h2>

            <div className="customer-booking-vehicles">
              {DELIVERY_TYPES.map(({ vehicleType, label, description, color, Icon, image }) => (
                <button
                  key={vehicleType}
                  type="button"
                  onClick={() => selectDeliveryType(vehicleType)}
                  aria-label={`${label} delivery`}
                  className="customer-booking-vehicle-card"
                >
                  <span className="customer-booking-vehicle-icon">
                    {image ? (
                      <img
                        src={image}
                        alt=""
                        aria-hidden="true"
                        className="customer-booking-vehicle-image"
                        draggable="false"
                      />
                    ) : (
                      <Icon vehicleType={vehicleType} className="h-[74px] w-[100px]" style={{ color }} />
                    )}
                  </span>
                  <span className="customer-booking-vehicle-label">{label}</span>
                  <span className="customer-booking-vehicle-description">{description}</span>
                </button>
              ))}
            </div>

            <div className="customer-booking-destination">
              <button
                type="button"
                onClick={() => selectDeliveryType('BICYCLE')}
                className="customer-booking-search-input flex items-center gap-[14px] text-left"
                style={{
                  background: 'transparent',
                  border: 0,
                  minHeight: 44,
                  color: newStopForm.address ? '#202020' : '#636363',
                  cursor: 'pointer'
                }}
              >
                <Search className="customer-booking-search-icon" aria-hidden="true" />
                <span className="min-w-0 truncate">{newStopForm.address || 'Where to?'}</span>
              </button>
              <button
                type="button"
                onClick={() => selectDeliveryType('BICYCLE')}
                className="customer-booking-map-button"
              >
                <MapPin className="h-6 w-6" aria-hidden="true" />
                Map it
              </button>
            </div>

            {!newStopForm.address.trim() && (
              <section aria-label="Recent delivery destinations" className="customer-booking-recents">
                {recentDeliveryStops.length > 0 ? recentDeliveryStops.map(stop => (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => updateDeliveryAddress(
                      deliveryAddresses[0].id,
                      stop.address,
                      { lat: stop.lat, lng: stop.lng }
                    )}
                    className="customer-booking-recent-item"
                  >
                    <span className="customer-booking-recent-icon">
                      <Clock className="h-9 w-9" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="customer-booking-recent-address">{stop.address}</span>
                      <span className="customer-booking-recent-subtitle">
                        {stop.name || stop.pickupAddress || 'Recent delivery'}
                      </span>
                    </span>
                  </button>
                )) : (
                  <p className="customer-booking-empty-recents">
                    Recent delivery addresses will appear here.
                  </p>
                )}
              </section>
            )}
          </main>

        </div>
        )
      )}

      {showAddStopModal && (
        <section className="customer-route-entry" aria-label="Plan delivery route">
          <header className="customer-route-entry-header">
            <button
              type="button"
              onClick={() => {
                setShowAddStopModal(false);
                if (isDropLagSendFlow) setShowSendReceiveModal(true);
              }}
              aria-label={isDropLagSendFlow ? 'Back to send or receive' : 'Close route entry'}
              className="customer-route-close"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <h2>Route</h2>
            <div className="customer-route-header-actions">
              {isDropLagSendFlow ? (
                <span className="customer-route-type">
                  {dropLagDeliveryMode === 'SEND' ? 'Send' : 'Receive'}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddStopModal(false);
                    setShowDeliveryTypePicker(true);
                  }}
                  className="customer-route-type"
                  aria-label={`Change delivery type${selectedDeliveryType ? `, currently ${selectedDeliveryType.label}` : ''}`}
                >
                  {selectedDeliveryType?.label || 'Delivery'}
                </button>
              )}
              {isDropLagSendFlow && (
                <button
                  type="button"
                  onClick={returnToAdminOverview}
                  className="customer-route-home"
                  aria-label="Return to overview"
                  title="Return to overview"
                >
                  <Home className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
          </header>

          <div className="customer-route-entry-scroll">
            <div className="customer-route-location-card">
              <div className="customer-route-address-list">
                <div className="customer-route-address-row">
                  <span className="customer-route-indicator customer-route-indicator-pickup" aria-hidden="true" />
                  <AddressAutocomplete
                    id="business-delivery-pickup"
                    value={newStopForm.pickupAddress}
                    onChange={pickupAddress => setNewStopForm(previous => ({
                      ...previous,
                      pickupAddress,
                      pickupLat: null,
                      pickupLng: null
                    }))}
                    onSelect={(pickupAddress, location) => {
                      setPickupLocationError('');
                      setNewStopForm(previous => ({
                        ...previous,
                        pickupAddress,
                        pickupLat: location.lat,
                        pickupLng: location.lng
                      }));
                      setRouteOrigins(previous => ({ ...previous, [currentUser.id]: pickupAddress }));
                      setRouteOriginCoordinates(previous => ({ ...previous, [currentUser.id]: location }));
                    }}
                    placeholder={dropLagDeliveryMode === 'RECEIVE' ? 'Pickup address' : 'Pickup location'}
                    inputClassName="customer-route-address-input"
                    proximity={{ lat: currentLocationPoint?.lat, lng: currentLocationPoint?.lng }}
                  />
                  <button
                    type="button"
                    onClick={useCurrentLocationForPickup}
                    disabled={pickupLocationLoading}
                    aria-label="Use my current location as pickup"
                    title="Use my current location"
                    className="customer-route-location-button"
                  >
                    <Target className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
                {pickupLocationError && <p role="alert" className="customer-route-error">{pickupLocationError}</p>}

                {deliveryAddresses.map((destination, index) => (
                  <div className="customer-route-address-row" key={destination.id}>
                    <span className="customer-route-indicator customer-route-indicator-dropoff" aria-hidden="true" />
                    <AddressAutocomplete
                      id={`business-delivery-destination-${destination.id}`}
                      value={destination.address}
                      onChange={address => updateDeliveryAddress(destination.id, address)}
                      onSelect={(address, location) => updateDeliveryAddress(destination.id, address, location)}
                      proximity={{ lat: newStopForm.pickupLat, lng: newStopForm.pickupLng }}
                      placeholder={index === 0 ? 'Delivery address' : `Delivery stop ${index + 1}`}
                      inputClassName="customer-route-address-input"
                    />
                    {deliveryAddresses.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeDeliveryAddress(destination.id)}
                        aria-label={`Remove delivery stop ${index + 1}`}
                        className="customer-route-remove-button"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="customer-route-actions">
                <button
                  type="button"
                  onClick={addDeliveryAddress}
                  disabled={deliveryAddresses.length >= MAX_DELIVERY_ADDRESSES}
                  aria-label="Add another delivery stop"
                  title="Add another delivery stop"
                  className="customer-route-action-button"
                >
                  <Plus className="h-5 w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={swapPickupAndFirstDestination}
                  aria-label="Swap pickup and first delivery address"
                  title="Swap pickup and delivery"
                  className="customer-route-action-button"
                >
                  <ArrowDownUp className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {!deliveryAddresses[0]?.address.trim() && recentDeliveryStops.length > 0 && (
              <section className="customer-route-recents" aria-label="Recent delivery addresses">
                <h3>Recent places</h3>
                {recentDeliveryStops.map(stop => (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => updateDeliveryAddress(deliveryAddresses[0].id, stop.address, {
                      lat: stop.lat,
                      lng: stop.lng
                    })}
                    className="customer-route-recent-item"
                  >
                    <span className="customer-route-recent-icon">
                      <MapPin className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="customer-route-recent-copy">
                      <strong>{stop.address}</strong>
                      <span>{stop.pickupAddress || 'Recent delivery'}</span>
                    </span>
                  </button>
                ))}
              </section>
            )}

            {!isDropLagSendFlow && (
              <section className="customer-route-contact-list" aria-label="Delivery contact details">
                {deliveryAddresses.map((destination, index) => (
                  <div className="customer-route-contact-card" key={destination.id}>
                    {deliveryAddresses.length > 1 && <h3>Delivery {index + 1} contact</h3>}
                    <div className="customer-route-contact-fields">
                      <div>
                        <label htmlFor={`business-delivery-phone-${destination.id}`}>
                          Phone number <span>(required)</span>
                        </label>
                        <input
                          id={`business-delivery-phone-${destination.id}`}
                          type="tel"
                          autoComplete="tel"
                          value={destination.receiverPhone}
                          onChange={event => updateDeliveryProfile(destination.id, 'receiverPhone', event.target.value)}
                          placeholder="e.g. +234 801 234 5678"
                          className="customer-route-contact-input"
                        />
                      </div>
                      <div>
                        <label htmlFor={`business-delivery-email-${destination.id}`}>
                          Email <span>(optional)</span>
                        </label>
                        <input
                          id={`business-delivery-email-${destination.id}`}
                          type="email"
                          autoComplete="email"
                          value={destination.receiverEmail || ''}
                          onChange={event => updateDeliveryProfile(destination.id, 'receiverEmail', event.target.value)}
                          placeholder="recipient@example.com"
                          className="customer-route-contact-input"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {deliveryOfferError && (
              <p role="alert" className="customer-route-error customer-route-submit-error">
                {deliveryOfferError}
              </p>
            )}
          </div>

          <footer className="customer-route-entry-footer">
            <button
              type="button"
              onClick={() => isDropLagSendFlow ? continueDropLagRoute() : createDeliveryStop(true)}
              disabled={creatingDelivery}
              className="customer-route-search-button"
            >
              {creatingDelivery
                ? 'Searching for riders…'
                : isDropLagSendFlow ? 'Continue' : 'Search for riders'}
            </button>
          </footer>
        </section>
      )}
      {currentUser && ['ADMIN', 'DRIVER'].includes(currentUser.role) && supportChatOpen && createPortal(
        <div
          className="support-chat-backdrop"
          data-theme={(currentUser.role === 'DRIVER' ? isDarkMode : isAdminDarkMode) ? 'dark' : 'light'}
          onClick={() => setSupportChatOpen(false)}
        >
          <section
            className="support-chat-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-chat-title"
            onClick={event => event.stopPropagation()}
          >
            <header className="support-chat-header">
              <button
                type="button"
                className="support-chat-back-button"
                onClick={() => setSupportChatOpen(false)}
                aria-label="Back from Customer Care"
              >
                <ChevronLeft className="h-6 w-6" aria-hidden="true" />
              </button>
              <span className="support-chat-avatar" aria-hidden="true">
                <img src={brandLogo} alt="" />
              </span>
              <div className="support-chat-header-copy">
                <h3 id="support-chat-title">
                  DropLag Support
                  <CheckCircle2 className="support-chat-verified" aria-label="Verified" />
                </h3>
                <span><i aria-hidden="true" />Online now</span>
                {activeSupportThread?.caseId && (
                  <small className="support-chat-case-copy">{activeSupportThread.caseId}</small>
                )}
              </div>
              <div className="support-chat-header-actions">
                {activeSupportThread && (
                  <DispatchCallControls
                    supportThreadId={activeSupportThread.id}
                    currentUserId={currentUser.id}
                    request={apiRequest}
                    contactName="DropLag Support"
                    compactLauncher
                  />
                )}
                <button
                  type="button"
                  className="support-chat-close-button"
                  onClick={() => setSupportChatOpen(false)}
                  aria-label="Close support chat"
                >
                  <XCircle className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </header>

            <div className="support-chat-messages" role="log" aria-live="polite">
              {(activeSupportThread?.messages || []).map(message => (
                <div key={message.id} className={`support-chat-message-row ${message.sender === 'USER' ? 'is-outgoing' : 'is-incoming'}`}>
                  {message.sender !== 'USER' && (
                    <span className="support-chat-message-avatar" aria-hidden="true">
                      <img src={brandLogo} alt="" />
                    </span>
                  )}
                  <div className="support-chat-bubble">
                    {message.text}
                    <span className="support-chat-message-meta">
                      {message.createdAt
                        ? new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                        : ''}
                      {message.sender === 'USER' && <span className="support-chat-message-status" aria-label="Sent">✓✓</span>}
                    </span>
                  </div>
                </div>
              ))}

              {(!activeSupportThread || !activeSupportThread.messages?.length) && (
                <div className="support-chat-message-row is-incoming">
                  <span className="support-chat-message-avatar" aria-hidden="true">
                    <img src={brandLogo} alt="" />
                  </span>
                  <div className="support-chat-bubble">
                    <strong>Hello {currentUser.name?.split(/\s+/)[0] || 'there'} 👋</strong>
                    <span>How can we help you today?</span>
                    <span className="support-chat-message-meta">
                      {new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={sendSupportMessage} className="support-chat-composer">
              {supportError && <p className="support-chat-error" role="alert">{supportError}</p>}
              <label htmlFor="support-chat-message" className="sr-only">Support message</label>
              <div className="support-chat-composer-footer">
                <textarea
                  id="support-chat-message"
                  rows={1}
                  value={supportDraft}
                  onChange={event => setSupportDraft(event.target.value)}
                  placeholder="Type a message..."
                  className="support-chat-input"
                />
                <button
                  type="submit"
                  disabled={supportBusy}
                  aria-label={supportBusy ? 'Sending message' : 'Send message'}
                >
                  <ArrowUp className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body
      )}

      {/* --- MODAL 3: DELIVERY CONFIRMATION --- */}
      {podStop && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm ${podIsDarkMode ? 'bg-slate-950/85' : 'bg-slate-950/35'} p-0 sm:p-4`}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delivery-confirmation-title"
            className={`flex h-[100dvh] w-full max-w-[500px] flex-col overflow-y-auto p-5 shadow-2xl sm:h-auto sm:max-h-[92dvh] sm:rounded-3xl sm:p-6 ${podIsDarkMode ? 'border-slate-700 bg-slate-900 text-slate-100 sm:border' : 'border-slate-200 bg-white text-slate-950 sm:border'}`}
          >
            <header className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPodStop(null)}
                aria-label="Back to rider dashboard"
                className={`grid h-10 w-10 place-items-center rounded-full ${podIsDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <h2 className={`text-sm font-bold ${podIsDarkMode ? 'text-slate-100' : 'text-slate-800'}`}>Drop off</h2>
              <button
                type="button"
                onClick={() => setPodStop(null)}
                aria-label="Close delivery confirmation"
                className={`grid h-10 w-10 place-items-center rounded-full ${podIsDarkMode ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
              >
                <XCircle className="h-5 w-5" aria-hidden="true" />
              </button>
            </header>

            <div className="mt-7 text-center">
              <h1 id="delivery-confirmation-title" className={`text-2xl font-black sm:text-3xl ${podIsDarkMode ? 'text-slate-50' : 'text-slate-950'}`}>
                {podStop.deliveryVerificationRequired ? 'Enter recipient’s code' : 'Confirm delivery'}
              </h1>
              <p className={`mx-auto mt-3 max-w-md text-sm leading-relaxed ${podIsDarkMode ? 'text-slate-300' : 'text-slate-500'}`}>
                {podStop.deliveryVerificationRequired
                  ? `Ask ${podStop.name || 'the recipient'} for the code shared by the sender to confirm delivery.`
                  : 'Confirm who received the package and save the delivery proof.'}
              </p>
            </div>

            <div className={`mt-6 rounded-2xl border p-4 ${podIsDarkMode ? 'border-slate-700 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
              <p className={`text-[10px] font-extrabold uppercase tracking-wide ${podIsDarkMode ? 'text-violet-300' : 'text-violet-700'}`}>
                Recipient name &amp; phone number
              </p>
              <p className={`mt-2 text-sm font-bold ${podIsDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>
                {podStop.name || 'Recipient name not provided'}
              </p>
              {podStop.receiverPhone ? (
                <a
                  href={`tel:${podStop.receiverPhone}`}
                  className={`mt-1 inline-block text-sm font-semibold ${podIsDarkMode ? 'text-violet-300' : 'text-violet-700'}`}
                >
                  {podStop.receiverPhone}
                </a>
              ) : (
                <p className={`mt-1 text-xs ${podIsDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>Phone number not provided</p>
              )}
              <p className={`mt-3 border-t pt-3 text-xs leading-relaxed ${podIsDarkMode ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-600'}`}>
                {podStop.address || 'Delivery address not provided'}
              </p>
            </div>

            {podStop.deliveryVerificationRequired && (
              <div className="mt-6">
                <label htmlFor="delivery-verification-code" className={`mb-3 block text-sm font-semibold ${podIsDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                  Delivery code <span className="text-rose-500">(required)</span>
                </label>
                <div className={`relative mx-auto w-full max-w-[340px] rounded-xl focus-within:ring-2 ${podIsDarkMode ? 'focus-within:ring-violet-400' : 'focus-within:ring-violet-300'}`}>
                  <div
                    aria-hidden="true"
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(${podDeliveryCodeMaxLength}, minmax(0, 1fr))` }}
                  >
                    {Array.from({ length: podDeliveryCodeMaxLength }, (_, index) => (
                      <span
                        key={index}
                        className={`grid aspect-square max-h-[72px] place-items-center rounded-xl border text-2xl font-medium ${podIsDarkMode ? 'border-slate-600 text-slate-200' : 'border-violet-300 text-slate-600'}`}
                      >
                        {deliveryCodeInput[index] || ''}
                      </span>
                    ))}
                  </div>
                  <input
                    id="delivery-verification-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={podDeliveryCodeMaxLength}
                    required
                    aria-label={`Enter the ${podDeliveryCodeMaxLength}-digit recipient delivery code`}
                    value={deliveryCodeInput}
                    onChange={event => setDeliveryCodeInput(
                      event.target.value.replace(/\D/g, '').slice(0, podDeliveryCodeMaxLength)
                    )}
                    className="absolute inset-0 h-full w-full cursor-text opacity-0"
                  />
                </div>
                <p className={`mt-2 text-center text-xs ${podIsDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                  {podDeliveryCodeLength
                    ? 'Enter the four-digit code shared by the sender.'
                    : 'Enter the four-digit code (six digits for older deliveries).'}
                </p>
              </div>
            )}

            <label htmlFor="delivery-customer-name" className={`mt-6 block text-sm font-semibold ${podIsDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
              Person receiving package <span className="text-rose-500">(required)</span>
              <input
                id="delivery-customer-name"
                type="text"
                required
                value={customerName}
                onChange={event => setCustomerName(event.target.value)}
                placeholder="Name of the person receiving the delivery"
                className={`${podFieldClass} mt-2`}
              />
            </label>

            <label className={`mt-5 block text-sm font-semibold ${podIsDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
              Additional notes
              <textarea
                value={driverNotes}
                onChange={event => setDriverNotes(event.target.value)}
                rows={3}
                placeholder="Add delivery confirmation notes..."
                className={`${podFieldClass} mt-2 resize-y`}
              />
            </label>

            <div className={`mt-5 rounded-3xl p-5 ${podIsDarkMode ? 'bg-slate-800' : 'bg-slate-100'}`}>
              <div className="flex items-center justify-between gap-3">
                <p className={`text-sm font-semibold ${podIsDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>Trip earnings</p>
                <p className={`text-lg font-black ${podIsDarkMode ? 'text-violet-300' : 'text-violet-800'}`}>
                  {getRecordedRiderEarnings(podStop) === null
                    ? 'Not recorded'
                    : formatNaira(getRecordedRiderEarnings(podStop))}
                </p>
              </div>
              <p className={`mt-2 text-xs ${podIsDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Earnings shown are the recorded rider payout for this delivery.
              </p>
            </div>

            <div className="mt-5">
              <label className={`block text-sm font-semibold ${podIsDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                Customer signature <span className="text-rose-500">(required)</span>
              </label>
              <p className={`mb-2 mt-1 text-xs ${podIsDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Ask the recipient to sign below.
              </p>
              <canvas
                ref={canvasRef}
                width={360}
                height={120}
                aria-label="Customer signature pad"
                onMouseDown={startDrawing}
                onMouseMove={draw}
                onMouseUp={stopDrawing}
                onTouchStart={startDrawing}
                onTouchMove={draw}
                onTouchEnd={stopDrawing}
                className={`h-28 w-full cursor-crosshair rounded-xl border touch-none ${podIsDarkMode ? 'border-slate-700 bg-slate-950' : 'border-slate-300 bg-white'}`}
              />
              <button
                type="button"
                onClick={() => {
                  const canvas = canvasRef.current;
                  const context = canvas?.getContext('2d');
                  if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
                  setSignatureCaptured(false);
                  setPodError('');
                }}
                className={`mt-2 text-xs font-semibold ${podIsDarkMode ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`}
              >
                Clear signature
              </button>
            </div>

            <div className="mt-5 space-y-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleCustomerPhoto}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className={`w-full rounded-xl border px-4 py-3 text-sm font-bold ${podIsDarkMode ? 'border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                Take / Choose delivery photo
              </button>
              {customerPhoto && (
                <img
                  src={customerPhoto}
                  alt="Delivery proof"
                  className={`max-h-40 w-full rounded-xl border object-contain ${podIsDarkMode ? 'border-slate-700 bg-slate-950' : 'border-slate-200 bg-slate-50'}`}
                />
              )}
              {photoError && <p className="text-sm font-semibold text-rose-500">{photoError}</p>}
            </div>

            {podError && <p role="alert" className="mt-4 text-sm font-semibold text-rose-500">{podError}</p>}

            <button
              type="button"
              onClick={confirmPODDelivery}
              disabled={podSaving}
              className="mt-5 w-full rounded-xl bg-violet-700 px-4 py-4 text-sm font-extrabold text-white shadow-lg transition hover:bg-violet-800 disabled:cursor-wait disabled:opacity-60"
            >
              {podSaving ? 'Saving proof…' : 'Verify & complete delivery'}
            </button>
            <button
              type="button"
              onClick={() => setPodStop(null)}
              className={`mt-3 w-full rounded-xl border px-4 py-3 text-sm font-bold ${podIsDarkMode ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}
            >
              Back to ride
            </button>
          </section>
        </div>
      )}

    </div>
    </>
  );
}

export default function App() {
  const [route, setRoute] = useState(window.location.hash);

  useEffect(() => {
    const updateRoute = () => setRoute(window.location.hash);
    window.addEventListener('hashchange', updateRoute);
    return () => window.removeEventListener('hashchange', updateRoute);
  }, []);

  return route === '#/super-admin'
    ? <SuperAdminDashboard />
    : <RoutePlannerApp />;
}