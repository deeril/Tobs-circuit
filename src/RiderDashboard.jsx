import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bell, CheckCircle2, ChevronRight, CreditCard, Home, MapPin, Moon,
  Map as MapIcon, MessageSquare, Package, Phone, Radio, Settings2, Sun, UserRound,
  Volume2, VolumeX, Wallet
} from 'lucide-react';
import DeliveryChatPanel from './DeliveryChatPanel.jsx';
import NotificationSoundSettings from './NotificationSoundSettings.jsx';
import {
  getSavedNotificationSound,
  playNotificationSound,
  saveNotificationSound,
  unlockNotificationAudio
} from './notification-sounds.js';
import {
  countCompletedTripsToday,
  getNextActiveRide,
  getRecordedRiderEarnings,
  getRiderEarningsSummary
} from './rider-dashboard-utils.js';
import './RiderDashboard.css';

const TERMINAL_STATUSES = new Set([
  'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
]);
const COMPLETED_STATUSES = new Set(['DELIVERED', 'COMPLETED']);
const RIDER_PROGRESS_STEPS = ['Offer', 'Accepted', 'Pickup', 'On route', 'Delivered'];
const RIDER_SECTIONS = [
  { id: 'HOME', label: 'Home', icon: Home },
  { id: 'RIDES', label: 'Rides', icon: Package },
  { id: 'EARNINGS', label: 'Earnings', icon: Wallet },
  { id: 'PROFILE', label: 'Profile', icon: UserRound }
];

function getStatus(stop) {
  return String(stop.dispatchStatus || stop.status || 'ASSIGNED').toUpperCase();
}

function formatNgn(amount) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0
  }).format(amount);
}

function formatDeliveryDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Delivery date unavailable';
}

function initials(name) {
  return String(name || 'Rider')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] || '')
    .join('')
    .toUpperCase();
}

function getRiderProgressIndex(stop) {
  const status = getStatus(stop);
  if (COMPLETED_STATUSES.has(status)) return 4;
  if (['HEADING_TO_DESTINATION', 'ARRIVED_AT_DESTINATION'].includes(status)) return 3;
  if (['HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP'].includes(status)) return 2;
  if (['RIDER_ASSIGNED', 'RIDER_ACCEPTED'].includes(status)) return 1;
  return 0;
}

function getOfferDistance(stop) {
  const distance = Number(stop?.routeDistanceKm);
  return Number.isFinite(distance) && distance > 0 ? `${distance.toFixed(1)} km` : null;
}

function riderNotificationTitle(type) {
  switch (type) {
    case 'OFFER_RECEIVED': return 'New delivery offer';
    case 'OFFER_TAKEN': return 'Ride taken by another rider';
    case 'INCOMING_CALL': return 'Incoming voice call';
    case 'MISSED_CALL': return 'Missed voice call';
    case 'DELIVERY_MESSAGE': return 'New chat message';
    case 'DELIVERY_STATUS': return 'Ride status update';
    case 'RIDER_ACCEPTED': return 'Ride accepted';
    default: return String(type || 'Dispatch update').replaceAll('_', ' ').toLowerCase();
  }
}

function RiderDashboard({
  currentUser,
  isDarkMode,
  onToggleDarkMode,
  now,
  routes,
  offers,
  mapContent,
  selectedStopId,
  gpsActive,
  gpsStatus,
  gpsError,
  availabilitySaving,
  availabilityError,
  dispatchProfileForm,
  dispatchProfileSaving,
  dispatchProfileError,
  payoutForm,
  payoutSaving,
  payoutError,
  payoutNotice,
  deliveryOfferError,
  routeStatus,
  respondingOfferId,
  deliveryCompletion,
  onDismissDeliveryCompletion,
  isPreviewSession,
  request,
  onLogout,
  onOpenSupport,
  onToggleGps,
  onToggleAvailability,
  onDispatchProfileChange,
  onSaveDispatchProfile,
  onPayoutChange,
  onSavePayout,
  onSetRouteStatus,
  onRespondToOffer,
  onSelectStop,
  onConfirmPickup,
  onMarkDelivered,
  onOpenNavigation,
  admins
}) {
  const [page, setPage] = useState('HOME');
  const [orderFilter, setOrderFilter] = useState('ALL');
  const [selectedOfferId, setSelectedOfferId] = useState('');
  const [cashoutOpen, setCashoutOpen] = useState(false);
  const [cashoutAmount, setCashoutAmount] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [dispatchNotifications, setDispatchNotifications] = useState([]);
  const [notificationError, setNotificationError] = useState('');
  const [notificationSoundsEnabled, setNotificationSoundsEnabled] = useState(true);
  const [notificationSoundId, setNotificationSoundId] = useState(() => getSavedNotificationSound(currentUser?.id));
  const [notificationPreferenceError, setNotificationPreferenceError] = useState('');
  const [notificationAudioReady, setNotificationAudioReady] = useState(false);
  const [notificationAudioError, setNotificationAudioError] = useState('');
  const closeChat = useCallback(() => setChatOpen(false), []);
  const dashboardRef = useRef(null);
  const notificationAudioRef = useRef(null);
  const knownNotificationIdsRef = useRef(null);
  const knownOfferIdsRef = useRef(null);
  const notificationPreferenceUserRef = useRef(currentUser?.id);
  const visibleDispatchNotifications = currentUser?.id && !isPreviewSession ? dispatchNotifications : [];
  const unreadNotificationCount = visibleDispatchNotifications.filter(item => !item.read_at).length;
  const payoutAccountNumber = String(payoutForm.bankAccountNumber || '');
  const payoutAccountLabel = payoutAccountNumber.length >= 4
    ? `Account ending in ${payoutAccountNumber.slice(-4)}`
    : payoutAccountNumber
      ? 'Account details saved'
      : 'Add account details in your profile';
  const deliveredToday = countCompletedTripsToday(routes, now);
  const activeRoutes = useMemo(() => routes.filter(stop => !TERMINAL_STATUSES.has(getStatus(stop))), [routes]);
  const earnings = useMemo(() => getRiderEarningsSummary(routes, now), [routes, now]);
  const selectedRoute = routes.find(stop => stop.id === selectedStopId) || null;
  const selectedOffer = offers.find(offer => offer.id === selectedOfferId) || null;
  const selectedRide = selectedRoute || (selectedOffer ? null : activeRoutes[0] || null);
  const trackingStop = selectedRoute || selectedOffer?.stop || activeRoutes[0] || null;
  const rideAdmin = selectedRide
    ? admins.find(admin => admin.id === selectedRide.ownerAdminId) || null
    : null;
  const rideAdminPhone = rideAdmin?.phone || selectedRide?.adminPhone;
  const profileFields = [
    currentUser.name,
    currentUser.email,
    currentUser.phone,
    currentUser.zone,
    payoutForm.bankName,
    payoutForm.bankAccountNumber
  ];
  const profileCompletion = Math.round(profileFields.filter(Boolean).length / profileFields.length * 100);
  const sortedRoutes = useMemo(() => [...routes].sort((left, right) =>
    (left.routeSequence ?? left.routeOrder ?? Number.MAX_SAFE_INTEGER)
      - (right.routeSequence ?? right.routeOrder ?? Number.MAX_SAFE_INTEGER)
  ), [routes]);
  const nextCompletionRide = deliveryCompletion
    ? getNextActiveRide(sortedRoutes, deliveryCompletion.stop?.id)
    : null;
  const playSelectedNotificationSound = useCallback(() => {
    if (!notificationSoundsEnabled) return;
    unlockNotificationAudio(notificationAudioRef)
      .then(audioContext => {
        playNotificationSound(audioContext, notificationSoundId);
        setNotificationAudioReady(true);
        setNotificationAudioError('');
      })
      .catch(error => {
        console.warn('Could not play rider notification sound:', error);
        setNotificationAudioError(error.message);
      });
  }, [notificationSoundId, notificationSoundsEnabled]);

  useEffect(() => {
    if (notificationPreferenceUserRef.current === currentUser?.id) return;
    notificationPreferenceUserRef.current = currentUser?.id;
    knownNotificationIdsRef.current = null;
    knownOfferIdsRef.current = null;
    setNotificationAudioReady(false);
    setNotificationAudioError('');
    setNotificationSoundId(getSavedNotificationSound(currentUser?.id));
    setNotificationPreferenceError('');
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id || isPreviewSession) return undefined;
    let active = true;
    const unlock = () => {
      unlockNotificationAudio(notificationAudioRef)
        .then(audioContext => {
          if (active) setNotificationAudioReady(audioContext?.state === 'running');
        })
        .catch(error => {
          console.warn('Notification sound is unavailable:', error);
          if (active) setNotificationAudioError('Tap Enable sound to allow audio alerts on this device.');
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
  }, [currentUser?.id, isPreviewSession]);

  useEffect(() => {
    if (!currentUser?.id || isPreviewSession) return;
    const incomingOfferIds = new Set(offers.map(offer => String(offer.id)));
    const knownOfferIds = knownOfferIdsRef.current;
    if (knownOfferIds) {
      for (const offerId of incomingOfferIds) {
        if (!knownOfferIds.has(offerId) && notificationSoundsEnabled) {
          playSelectedNotificationSound();
        }
      }
    }
    knownOfferIdsRef.current = incomingOfferIds;
  }, [currentUser?.id, isPreviewSession, offers, notificationSoundsEnabled, playSelectedNotificationSound]);

  useEffect(() => {
    if (!currentUser?.id || isPreviewSession) return undefined;
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || document.visibilityState === 'hidden') return;
      refreshing = true;
      try {
        const { notifications: latestNotifications = [] } = await request('/api/dispatch/notifications');
        if (active) {
          const knownIds = knownNotificationIdsRef.current;
          if (knownIds) {
            for (const notification of latestNotifications) {
              if (!knownIds.has(notification.notification_id)
                && !notification.read_at
                && notificationSoundsEnabled
                && notification.notification_type !== 'OFFER_RECEIVED') {
                playSelectedNotificationSound();
              }
            }
          }
          knownNotificationIdsRef.current = new Set(
            latestNotifications.map(notification => notification.notification_id)
          );
          setDispatchNotifications(latestNotifications);
          setNotificationError('');
        }
      } catch (error) {
        console.error('Could not refresh rider notifications:', error);
        if (active) setNotificationError(`Notifications could not be refreshed: ${error.message}`);
      } finally {
        refreshing = false;
      }
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    const intervalId = window.setInterval(refresh, 12_000);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(intervalId);
    };
  }, [currentUser?.id, isPreviewSession, notificationSoundsEnabled, playSelectedNotificationSound, request]);

  const enableNotificationSound = async () => {
    setNotificationAudioError('');
    try {
      await unlockNotificationAudio(notificationAudioRef);
      setNotificationAudioReady(true);
    } catch (error) {
      console.error('Could not enable rider notification sound:', error);
      setNotificationAudioError(error.message);
    }
  };

  const previewNotificationSound = async (soundId = notificationSoundId) => {
    setNotificationAudioError('');
    try {
      const audioContext = await unlockNotificationAudio(notificationAudioRef);
      playNotificationSound(audioContext, soundId);
      setNotificationAudioReady(true);
    } catch (error) {
      console.error('Could not preview rider notification sound:', error);
      setNotificationAudioError(error.message);
    }
  };

  const navigateRiderSection = section => {
    const targetPage = section === 'TRACKING'
      ? 'TRACKING'
      : section === 'ROUTES' || section === 'ORDERS'
        ? 'RIDES'
        : RIDER_SECTIONS.some(item => item.id === section)
          ? section
          : 'HOME';
    setPage(targetPage);
    window.setTimeout(() => {
      dashboardRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }, 0);
  };

  const openRide = stop => {
    setSelectedOfferId('');
    setPage('TRACKING');
    setChatOpen(false);
    onSelectStop(stop);
  };

  const openOffer = offer => {
    setSelectedOfferId(offer.id);
    setPage('TRACKING');
    setChatOpen(false);
    if (offer.stop) onSelectStop(offer.stop);
  };

  const continueAfterDelivery = () => {
    if (nextCompletionRide) {
      setSelectedOfferId('');
      onSelectStop(nextCompletionRide);
      onDismissDeliveryCompletion();
      navigateRiderSection('HOME');
      onOpenNavigation(nextCompletionRide);
      return;
    }

    onDismissDeliveryCompletion();
    navigateRiderSection('HOME');
    if (!currentUser.isAvailable) void onToggleAvailability();
  };

  const openRiderNotification = async notification => {
    try {
      await request(`/api/dispatch/notifications/${encodeURIComponent(notification.notification_id)}/read`, {
        method: 'PATCH'
      });
      setDispatchNotifications(previous => previous.map(item =>
        item.notification_id === notification.notification_id
          ? { ...item, read_at: item.read_at || new Date().toISOString() }
          : item
      ));
      setNotificationError('');
    } catch (error) {
      console.error('Could not mark rider notification as read:', error);
      setNotificationError(`Notification could not be marked read: ${error.message}`);
    }
    setNotificationsOpen(false);
    if (notification.notification_type === 'OFFER_RECEIVED') {
      const offer = offers.find(item =>
        String(item.id) === String(notification.payload?.offerId)
      );
      if (offer) {
        openOffer(offer);
      } else {
        setNotificationError('This offer is no longer available. Check your incoming rides for current offers.');
      }
      return;
    }
    const stop = routes.find(item => String(item.id) === String(notification.delivery_id));
    if (!stop) return;
    openRide(stop);
    if (['DELIVERY_MESSAGE', 'INCOMING_CALL'].includes(notification.notification_type)) {
      setChatOpen(true);
    }
  };

  const renderEarnings = () => {
    const maxWeeklyEarnings = Math.max(...earnings.weekly.map(day => day.recordedNgn), 0);

    return (
      <main className="rider-main rider-scroll-panel mx-auto w-full space-y-3 px-3 pb-8 pt-3 sm:px-4">
        <section>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-violet-700">Rider workspace</p>
          <h1 className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl">Earnings &amp; wallet</h1>
          <p className="mt-1 text-sm text-slate-500">See recorded delivery earnings and cashout setup.</p>
        </section>

        <section className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(260px,0.7fr)]">
          <article className="rider-earnings-atm-card rounded-3xl p-5 text-white shadow-lg sm:p-6">
            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard size={19} aria-hidden="true" />
                <span className="text-[10px] font-extrabold uppercase tracking-[0.16em]">DropLag earnings</span>
              </div>
              <span className="rounded-full bg-white/15 px-2.5 py-1 text-[9px] font-bold">RECORDED</span>
            </div>
            <div className="relative z-10 mt-4 flex items-center justify-between">
              <span className="rider-earnings-chip" aria-hidden="true"><i /></span>
              <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-white/70">Rider card</span>
            </div>
            <div className="relative z-10 mt-6">
              <p className="text-[10px] font-semibold text-white/75">Total recorded earnings</p>
              <p className="mt-1 text-3xl font-black tracking-tight text-white sm:text-4xl">{formatNgn(earnings.totalRecordedNgn)}</p>
            </div>
            <div className="relative z-10 mt-5 flex items-end justify-between gap-3 border-t border-white/20 pt-3">
              <div className="min-w-0">
                <p className="text-[8px] font-bold uppercase tracking-[0.14em] text-white/65">Rider</p>
                <p className="mt-1 truncate text-[11px] font-extrabold text-white">{currentUser.name || 'Rider'}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[8px] font-bold uppercase tracking-[0.14em] text-white/65">Recorded today</p>
                <p className="mt-1 text-[11px] font-extrabold text-white">{formatNgn(earnings.todayRecordedNgn)}</p>
              </div>
            </div>
            <p className="relative z-10 mt-3 text-[10px] leading-relaxed text-white/80">
              {earnings.tripsWithRecordedEarnings} completed {earnings.tripsWithRecordedEarnings === 1 ? 'delivery has' : 'deliveries have'} a recorded earning amount.
              {earnings.tripsMissingEarnings > 0 && ` ${earnings.tripsMissingEarnings} completed ${earnings.tripsMissingEarnings === 1 ? 'delivery is' : 'deliveries are'} missing an amount.`}
            </p>
          </article>

          <article className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div>
              <p className="text-xs font-bold text-slate-500">Available wallet balance</p>
              <p className="mt-2 text-2xl font-black text-slate-800">Not connected</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                Recorded delivery earnings are not a withdrawable balance. Cashouts will be enabled after wallet services are connected.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCashoutAmount('');
                setCashoutOpen(true);
              }}
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white transition hover:bg-violet-800"
            >
              <Wallet size={16} /> Cashout setup
            </button>
          </article>
        </section>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[
            { label: 'Recorded today', amount: earnings.todayRecordedNgn },
            { label: 'Recorded this week', amount: earnings.weekRecordedNgn }
          ].map(({ label, amount }) => (
            <article key={label} className="rounded-2xl border border-violet-100 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-violet-800">{label}</p>
              <p className="mt-2 text-xl font-black text-slate-950">{formatNgn(amount)}</p>
            </article>
          ))}
          <article className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-1">
            <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Completed deliveries</p>
            <p className="mt-2 text-xl font-black text-slate-950">{earnings.completedTrips.length}</p>
          </article>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-slate-950">Weekly recorded earnings</h2>
              <p className="mt-1 text-[11px] text-slate-500">Monday–Sunday, based on delivered routes with recorded amounts.</p>
            </div>
            <span className="text-xs font-extrabold text-violet-800">{formatNgn(earnings.weekRecordedNgn)}</span>
          </div>
          {maxWeeklyEarnings > 0 ? (
            <div className="mt-4 grid h-28 grid-cols-7 items-end gap-2" aria-label="Weekly recorded earnings chart">
              {earnings.weekly.map(day => (
                <div key={day.key} className="flex h-full min-w-0 flex-col items-center justify-end gap-2">
                  <div
                    className="w-full max-w-10 rounded-t-lg bg-violet-600"
                    style={{ height: `${day.recordedNgn ? Math.max(8, day.recordedNgn / maxWeeklyEarnings * 100) : 0}%` }}
                    title={`${day.label}: ${formatNgn(day.recordedNgn)}`}
                  />
                  <span className="text-[10px] font-semibold text-slate-500">{day.label}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-xs text-slate-500">
              No recorded earnings for this week yet.
            </p>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-3">
            <h2 className="text-sm font-black text-slate-950">Completed delivery earnings</h2>
            <p className="mt-1 text-[11px] text-slate-500">Amounts shown here come from the delivery record.</p>
          </div>
          {earnings.completedTrips.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
              Completed deliveries with earnings will appear here.
            </p>
          ) : (
            <div className="space-y-2">
              {earnings.completedTrips.map(stop => {
                const amount = getRecordedRiderEarnings(stop);
                return (
                  <article key={stop.id} className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-slate-900">{stop.name || 'Delivery'}</p>
                      <p className="mt-1 truncate text-[10px] text-slate-500">{formatDeliveryDate(stop.deliveredAt)}</p>
                    </div>
                    <span className="shrink-0 text-xs font-black text-violet-800">
                      {amount === null ? 'Not recorded' : formatNgn(amount)}
                    </span>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    );
  };

  const renderRides = () => {
    const filteredRoutes = sortedRoutes.filter(stop => {
      const status = getStatus(stop);
      if (orderFilter === 'ACTIVE') return !TERMINAL_STATUSES.has(status);
      if (orderFilter === 'HISTORY') return TERMINAL_STATUSES.has(status);
      return true;
    });
    const completedRideCount = sortedRoutes.filter(stop => COMPLETED_STATUSES.has(getStatus(stop))).length;

    return (
      <main className="rider-main rider-scroll-panel rider-rides-page mx-auto w-full space-y-3 px-3 pb-8 pt-3 sm:px-4">
        <section className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-violet-700">Rider workspace</p>
            <h1 className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl">Rides</h1>
            <p className="mt-1 text-sm text-slate-500">Incoming requests, accepted rides and delivery history.</p>
          </div>
          <div className="rounded-xl bg-violet-50 px-3 py-2 text-xs font-extrabold text-violet-800">
            {offers.length} incoming · {activeRoutes.length} active
          </div>
        </section>

        {deliveryOfferError && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            {deliveryOfferError}
          </p>
        )}

        <section className="space-y-3" aria-labelledby="incoming-rides-heading">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="incoming-rides-heading" className="text-sm font-black text-slate-950">Incoming rides</h2>
              <p className="mt-1 text-[11px] text-slate-500">Review the route before accepting a request.</p>
            </div>
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-extrabold text-amber-800">{offers.length} new</span>
          </div>

          {offers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center">
              <Package className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-2 text-xs font-bold text-slate-700">No incoming rides</p>
              <p className="mt-1 text-[10px] text-slate-500">New requests can also arrive while you are on a route, if capacity allows.</p>
            </div>
          ) : offers.map(offer => {
            const stop = offer.stop || {};
            const amount = getRecordedRiderEarnings(stop);
            const distance = getOfferDistance(stop);
            const eta = Number(stop.routeEtaMinutes);
            const routeEta = Number.isFinite(eta) && eta > 0 ? `${Math.round(eta)} min` : null;
            const weight = Number(stop.packageWeightKg);
            const packageDetails = [
              stop.packageSize,
              Number.isFinite(weight) && weight > 0 ? `${weight} kg` : null
            ].filter(Boolean).join(' · ');

            return (
              <article key={offer.id} className="rider-offer-card rider-acceptance-card rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
                <button
                  type="button"
                  className="rider-offer-route w-full text-left"
                  onClick={() => openOffer(offer)}
                  aria-label={`Review route for ${stop.name || offer.businessName || 'incoming ride'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rider-new-request-badge">
                      <i aria-hidden="true" />
                      New request
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {[distance, routeEta].filter(Boolean).join(' · ') || 'Route details'}
                    </span>
                  </div>

                  <div className="mt-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-black text-slate-950">{stop.name || offer.businessName || 'Delivery request'}</h3>
                      <p className="mt-1 truncate text-[10px] text-slate-500">{offer.businessName || 'Dispatch offer'}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">Rider payout</p>
                      <p className="mt-0.5 text-sm font-black text-violet-800">{amount === null ? 'Not provided' : formatNgn(amount)}</p>
                    </div>
                  </div>

                  <div className="rider-offer-itinerary mt-3">
                    <div className="rider-offer-stop">
                      <i className="is-pickup" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Pickup</p>
                        <p className="truncate text-[11px] font-bold text-slate-900">{stop.pickupAddress || stop.pickupLocation || 'Pickup address unavailable'}</p>
                      </div>
                    </div>
                    <div className="rider-offer-stop">
                      <i className="is-dropoff" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Drop-off</p>
                        <p className="truncate text-[11px] font-bold text-slate-900">{stop.address || 'Drop-off address unavailable'}</p>
                      </div>
                    </div>
                  </div>

                  {packageDetails && <p className="mt-2 text-[10px] text-slate-500">Package · {packageDetails}</p>}
                  <p className="mt-2 text-[10px] font-bold text-violet-800">Tap to review the route</p>
                </button>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={respondingOfferId === offer.id}
                    onClick={() => onRespondToOffer(offer, 'reject')}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-[11px] font-extrabold text-slate-700 disabled:opacity-50"
                  >
                    {respondingOfferId === offer.id ? 'Please wait…' : 'Decline'}
                  </button>
                  <button
                    type="button"
                    disabled={respondingOfferId === offer.id || offer.canAccept === false}
                    onClick={() => onRespondToOffer(offer, 'accept')}
                    className="rider-offer-accept relative overflow-hidden rounded-xl bg-violet-700 px-3 py-3 text-[11px] font-extrabold text-white disabled:opacity-50"
                  >
                    {respondingOfferId === offer.id
                      ? 'Accepting…'
                      : offer.canAccept === false
                        ? 'Waiting for capacity'
                        : `Accept${amount === null ? '' : ` · ${formatNgn(amount)}`}`}
                  </button>
                </div>
                {offer.canAccept === false && (
                  <p className="mt-2 text-[10px] font-semibold text-amber-700">
                    This offer stays pending until you have room for another delivery or another rider accepts it.
                  </p>
                )}
                <p className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-500">
                  <MessageSquare size={12} aria-hidden="true" />
                  Chat is available after you accept the ride.
                </p>
              </article>
            );
          })}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-slate-950">My rides</h2>
              <p className="mt-1 text-[11px] text-slate-500">{completedRideCount} completed · {routes.length} total</p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter rides">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'ACTIVE', label: 'Active' },
              { id: 'HISTORY', label: 'History' }
            ].map(filter => (
              <button
                type="button"
                key={filter.id}
                aria-pressed={orderFilter === filter.id}
                onClick={() => setOrderFilter(filter.id)}
                className={`rounded-full px-3 py-2 text-[11px] font-extrabold transition ${
                  orderFilter === filter.id
                    ? 'bg-violet-700 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-violet-50 hover:text-violet-800'
                }`}
              >
                {filter.label}
              </button>
            ))}
            </div>
          </div>

          {filteredRoutes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center">
              <Package className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-bold text-slate-700">No rides in this view</p>
              <p className="mt-1 text-xs text-slate-500">Accepted rides and completed deliveries will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRoutes.map(stop => {
                const status = getStatus(stop);
                const amount = getRecordedRiderEarnings(stop);
                const completed = COMPLETED_STATUSES.has(status);
                const terminal = TERMINAL_STATUSES.has(status);
                return (
                  <article key={stop.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-extrabold text-slate-950">{stop.name || 'Delivery'}</p>
                        <p className="mt-1 text-[10px] text-slate-500">
                          {stop.routeSequence ? `Stop ${stop.routeSequence} · ` : ''}{formatDeliveryDate(stop.deliveredAt || stop.updatedAt || stop.createdAt)}
                        </p>
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-[9px] font-extrabold ${
                        completed ? 'bg-violet-100 text-violet-800' : terminal ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'
                      }`}>
                        {status.replaceAll('_', ' ')}
                      </span>
                    </div>
                    {!terminal && (
                      <div className="mt-3" aria-label="Rider acceptance and delivery progress">
                        <div className="grid grid-cols-5 gap-1">
                          {RIDER_PROGRESS_STEPS.map((step, index) => {
                            const progressIndex = getRiderProgressIndex(stop);
                            return (
                              <div key={step} className={`rider-progress-step ${index <= progressIndex ? 'is-complete' : ''}`}>
                                <i aria-hidden="true" />
                                <span>{step}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="rider-offer-itinerary mt-3">
                      <div className="rider-offer-stop">
                        <i className="is-pickup" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Pickup</p>
                          <p className="truncate text-[11px] font-semibold text-slate-800">{stop.pickupAddress || stop.pickupLocation || 'Pickup not provided'}</p>
                        </div>
                      </div>
                      <div className="rider-offer-stop">
                        <i className="is-dropoff" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Drop-off</p>
                          <p className="truncate text-[11px] font-semibold text-slate-800">{stop.address || 'Delivery address not provided'}</p>
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
                      <span className="text-[11px] font-semibold text-slate-500">
                        {amount === null ? 'Earnings not recorded' : `Recorded: ${formatNgn(amount)}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRide(stop)}
                      className="mt-3 w-full rounded-xl bg-violet-700 px-3 py-3 text-[11px] font-extrabold text-white"
                    >
                      {completed ? 'View ride details' : 'Live tracking & chat'}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    );
  };

  const renderTracking = () => {
    const trackingStatus = trackingStop ? getStatus(trackingStop) : '';
    const isPendingOffer = Boolean(selectedOffer && !selectedRoute);
    const trackingAdmin = trackingStop
      ? admins.find(admin => admin.id === trackingStop.ownerAdminId) || null
      : null;
    const trackingAdminPhone = trackingAdmin?.phone || trackingStop?.adminPhone;

    return (
      <main className="rider-main rider-scroll-panel rider-tracking-page mx-auto w-full space-y-3 px-3 pb-8 pt-3 sm:px-4">
        <section className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigateRiderSection('RIDES')}
            aria-label="Back to rides"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-violet-700">
              {isPendingOffer ? 'Route preview' : 'Live tracking'}
            </p>
            <h1 className="truncate text-lg font-black text-slate-950">{trackingStop?.name || 'Your route'}</h1>
          </div>
        </section>

        {deliveryOfferError && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            {deliveryOfferError}
          </p>
        )}

        <section className="rider-tracking-map rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
          <div className="h-[300px] overflow-hidden rounded-xl sm:h-[360px]">{mapContent}</div>
          <div className="flex items-center justify-between gap-2 px-2 py-2">
            <div className="min-w-0">
              <p className="truncate text-[10px] font-extrabold text-slate-900">{gpsStatus}</p>
              {gpsError && (
                <p
                  role={isPreviewSession ? 'status' : 'alert'}
                  className={`truncate text-[10px] ${isPreviewSession ? 'text-slate-500' : 'text-rose-700'}`}
                >
                  {gpsError}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-pressed={gpsActive}
              disabled={isPreviewSession}
              onClick={onToggleGps}
              className={`shrink-0 rounded-lg px-3 py-2 text-[10px] font-extrabold disabled:cursor-not-allowed disabled:opacity-60 ${
                isPreviewSession
                  ? 'bg-slate-100 text-slate-500'
                  : gpsActive ? 'bg-slate-100 text-slate-700' : 'bg-violet-700 text-white'
              }`}
            >
              {isPreviewSession ? 'Preview only' : gpsActive ? 'Stop sharing' : 'Share location'}
            </button>
          </div>
        </section>

        {isPendingOffer ? (
          <section className="rider-acceptance-card rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="rider-new-request-badge"><i aria-hidden="true" />Incoming request</span>
              <span className="text-[10px] font-bold text-slate-500">
                {[getOfferDistance(selectedOffer.stop), selectedOffer.stop?.routeEtaMinutes ? `${selectedOffer.stop.routeEtaMinutes} min` : '']
                  .filter(Boolean).join(' · ')}
              </span>
            </div>
            <div className="mt-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-black text-slate-950">{selectedOffer.stop?.name || selectedOffer.businessName || 'Delivery request'}</h2>
                <p className="mt-1 text-[10px] text-slate-500">{selectedOffer.businessName || 'Dispatch offer'}</p>
              </div>
              <p className="shrink-0 text-right text-sm font-black text-violet-800">
                {getRecordedRiderEarnings(selectedOffer.stop) === null
                  ? 'Payout not provided'
                  : formatNgn(getRecordedRiderEarnings(selectedOffer.stop))}
              </p>
            </div>
            <div className="rider-offer-itinerary mt-4">
              <div className="rider-offer-stop">
                <i className="is-pickup" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Pickup</p>
                  <p className="text-xs font-bold text-slate-900">{selectedOffer.stop?.pickupAddress || selectedOffer.stop?.pickupLocation || 'Pickup address unavailable'}</p>
                </div>
              </div>
              <div className="rider-offer-stop">
                <i className="is-dropoff" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Drop-off</p>
                  <p className="text-xs font-bold text-slate-900">{selectedOffer.stop?.address || 'Drop-off address unavailable'}</p>
                </div>
              </div>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-500">
              <MessageSquare size={13} aria-hidden="true" />
              Chat opens after acceptance.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={respondingOfferId === selectedOffer.id}
                onClick={() => onRespondToOffer(selectedOffer, 'reject')}
                className="rounded-xl border border-slate-200 px-3 py-3 text-[11px] font-extrabold text-slate-700 disabled:opacity-50"
              >
                Decline
              </button>
              <button
                type="button"
                disabled={respondingOfferId === selectedOffer.id || selectedOffer.canAccept === false}
                onClick={() => onRespondToOffer(selectedOffer, 'accept')}
                className="rider-offer-accept relative flex items-center justify-center gap-1.5 overflow-hidden rounded-xl bg-violet-700 px-3 py-3 text-[11px] font-extrabold text-white disabled:opacity-50"
              >
                {respondingOfferId === selectedOffer.id
                  ? 'Accepting…'
                  : selectedOffer.canAccept === false
                    ? 'Waiting for capacity'
                  : (
                    <>
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>Accept ride</span>
                    </>
                  )}
              </button>
            </div>
            {selectedOffer.canAccept === false && (
              <p className="mt-2 text-[10px] font-semibold text-amber-700">
                This offer stays pending until you have room for another delivery or another rider accepts it.
              </p>
            )}
          </section>
        ) : trackingStop ? (
          <>
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[9px] font-extrabold uppercase tracking-wide text-violet-700">
                    {COMPLETED_STATUSES.has(trackingStatus) ? 'Completed ride' : 'Your ride'}
                  </p>
                  <h2 className="mt-1 truncate text-sm font-black text-slate-950">{trackingStop.name || 'Delivery'}</h2>
                  <p className="mt-1 text-[10px] text-slate-500">{trackingStatus.replaceAll('_', ' ')}</p>
                </div>
                {trackingAdminPhone && (
                  <a href={`tel:${trackingAdminPhone}`} className="shrink-0 rounded-lg bg-violet-50 p-2 text-violet-800" aria-label={`Call ${trackingAdmin?.name || 'dispatch'}`}>
                    <Phone size={16} />
                  </a>
                )}
              </div>
              <div className="mt-4 grid grid-cols-5 gap-1" aria-label="Rider acceptance and delivery progress">
                {RIDER_PROGRESS_STEPS.map((step, index) => {
                  const progressIndex = getRiderProgressIndex(trackingStop);
                  return (
                    <div key={step} className={`rider-progress-step ${index <= progressIndex ? 'is-complete' : ''}`}>
                      <i aria-hidden="true" />
                      <span>{step}</span>
                    </div>
                  );
                })}
              </div>
              <div className="rider-offer-itinerary mt-4">
                <div className="rider-offer-stop">
                  <i className="is-pickup" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Pickup</p>
                    <p className="text-xs font-semibold text-slate-900">{trackingStop.pickupAddress || trackingStop.pickupLocation || 'Pickup not provided'}</p>
                  </div>
                </div>
                <div className="rider-offer-stop">
                  <i className="is-dropoff" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Drop-off</p>
                    <p className="text-xs font-semibold text-slate-900">{trackingStop.address || 'Delivery address not provided'}</p>
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onOpenNavigation(trackingStop)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-extrabold text-slate-700"
                >
                  <MapIcon size={14} /> Open navigation
                </button>
                {trackingStop.dispatchStatus === 'HEADING_TO_PICKUP' && (
                  <button
                    type="button"
                    onClick={() => onConfirmPickup(trackingStop)}
                    className="rounded-lg bg-amber-100 px-3 py-2 text-[10px] font-extrabold text-amber-900"
                  >
                    Confirm pickup
                  </button>
                )}
                {!TERMINAL_STATUSES.has(trackingStatus) && (
                  <button
                    type="button"
                    onClick={() => onMarkDelivered(trackingStop)}
                    className="rounded-lg bg-violet-700 px-3 py-2 text-[10px] font-extrabold text-white"
                  >
                    Complete delivery
                  </button>
                )}
              </div>
            </section>
            <DeliveryChatPanel
              key={trackingStop.id}
              deliveryId={trackingStop.id}
              currentUserId={currentUser.id}
              request={request}
              autoOpen
              fullPage
              fullScreenOnOpen={chatOpen}
              onClose={closeChat}
              conversationTitle={`Chat with ${trackingAdmin?.name || trackingStop.orgName || 'dispatch admin'}`}
              isDarkMode={isDarkMode}
            />
          </>
        ) : (
          <p className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
            Select a ride to view its tracking details.
          </p>
        )}
      </main>
    );
  };

  const renderProfile = () => (
    <main className="rider-main rider-scroll-panel mx-auto w-full max-w-3xl space-y-3 px-3 pb-8 pt-3 sm:px-4">
      <button
        type="button"
        onClick={() => navigateRiderSection('DASHBOARD')}
        className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-700 shadow-sm"
      >
        <ArrowLeft size={17} /> Back to dashboard
      </button>

      <section className="relative rounded-[2rem] bg-white px-5 pb-6 pt-8 text-center shadow-sm sm:px-8">
        <span className="absolute right-5 top-5 rounded-full bg-violet-50 px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide text-violet-700">
          Rider profile
        </span>
        <div className="mx-auto grid h-24 w-24 place-items-center rounded-full border-4 border-white bg-violet-100 text-2xl font-black text-violet-800 shadow-md">
          {initials(currentUser.name)}
        </div>
        <h1 className="mt-4 text-2xl font-black text-slate-950">{currentUser.name || 'Rider'}</h1>
        <p className="mt-1 text-sm font-semibold text-slate-500">
          {currentUser.vehicle || currentUser.vehicleType || 'Delivery rider'}
        </p>
        <p className="mt-4 text-sm font-semibold text-violet-700">
          {deliveredToday} trip{deliveredToday === 1 ? '' : 's'} completed today
        </p>
        <p className="mx-auto mt-4 max-w-full truncate rounded-full bg-slate-100 px-4 py-2 text-xs font-bold text-slate-600 sm:w-fit">
          Rider ID: {currentUser.id}
        </p>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-violet-700">Shift availability</p>
          <p className="mt-1 text-sm font-bold text-slate-900">
            {currentUser.isAvailable ? 'Available for delivery offers' : 'Not accepting delivery offers'}
          </p>
          {availabilityError && <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{availabilityError}</p>}
        </div>
        <button
          type="button"
          aria-pressed={currentUser.isAvailable === true}
          onClick={onToggleAvailability}
          disabled={availabilitySaving}
          className={`rounded-xl px-4 py-2.5 text-xs font-extrabold disabled:opacity-50 ${
            currentUser.isAvailable ? 'bg-violet-100 text-violet-800' : 'bg-violet-700 text-white'
          }`}
        >
          {availabilitySaving ? 'Updating…' : currentUser.isAvailable ? 'Go unavailable' : 'Go available'}
        </button>
      </section>

      <section className="grid grid-cols-3 gap-2">
        {[
          { label: 'Trips today', value: deliveredToday },
          { label: 'On route', value: activeRoutes.length },
          { label: 'Recorded trips', value: earnings.tripsWithRecordedEarnings }
        ].map(metric => (
          <article key={metric.label} className="rider-card rounded-2xl border border-slate-700 bg-slate-900 p-2.5 text-center">
            <p className="text-sm font-black text-violet-700">{metric.value}</p>
            <p className="mt-1 text-[9px] font-semibold text-slate-500">{metric.label}</p>
          </article>
        ))}
      </section>

      <section className="rider-card rounded-2xl border border-slate-700 bg-slate-900 p-3.5">
        <h2 className="text-xs font-black uppercase tracking-wide text-slate-500">Vehicle &amp; dispatch gear</h2>
        <dl className="mt-2 divide-y divide-slate-700">
          {[
            ['Vehicle type', currentUser.vehicleType || currentUser.vehicle || 'Not provided'],
            ['Vehicle details', currentUser.vehicle || 'Not provided'],
            ['Operating area', currentUser.zone || 'Not provided']
          ].map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-3 py-2 text-[11px]">
              <dt className="text-slate-500">{label}</dt>
              <dd className="text-right font-bold text-slate-950">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
          Inspection and equipment records are not connected to this profile yet.
        </p>
      </section>

      <section className="rider-card rounded-2xl border border-slate-700 bg-slate-900 p-3.5">
        <h2 className="text-xs font-black uppercase tracking-wide text-slate-500">Documents &amp; compliance</h2>
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-600">Rider profile setup</span>
          <span className="rounded-md bg-violet-50 px-2 py-1 text-[9px] font-extrabold text-violet-800">
            {currentUser.driverProfileComplete === true ? 'Complete' : 'Status unavailable'}
          </span>
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
          Document verification details are not currently available in the rider dashboard.
        </p>
      </section>

      <section className="rider-card rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700">
              {isDarkMode ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
            </span>
            <div>
              <h2 className="text-lg font-black text-slate-950">App appearance</h2>
              <p className="text-xs text-slate-500">Choose a light or dark theme for the app on this device.</p>
            </div>
          </div>
          <button
            type="button"
            aria-pressed={isDarkMode}
            onClick={onToggleDarkMode}
            className="min-h-11 rounded-xl bg-violet-700 px-4 py-2.5 text-xs font-extrabold text-white"
          >
            {isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          </button>
        </div>
      </section>

      <NotificationSoundSettings
        idPrefix="rider"
        request={request}
        userId={currentUser.id}
        soundId={notificationSoundId}
        onSoundChange={nextSound => {
          setNotificationSoundId(nextSound);
          setNotificationPreferenceError('');
          try {
            saveNotificationSound(currentUser.id, nextSound);
          } catch (error) {
            console.error('Could not save notification sound preference:', error);
            setNotificationPreferenceError('The sound choice could not be saved on this device.');
          }
        }}
        onEnableSound={() => void enableNotificationSound()}
        onPreviewSound={soundId => void previewNotificationSound(soundId)}
        audioReady={notificationAudioReady}
        audioError={notificationAudioError}
        preferenceError={notificationPreferenceError}
      />

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-violet-700">Profile setup</p>
            <h2 className="mt-1 text-lg font-black text-slate-950">Your account is active</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              Add or update your payout account details here. They are encrypted and private to your rider account.
            </p>
          </div>
          <div
            className="grid h-16 w-16 shrink-0 place-items-center rounded-full border-[5px] border-violet-100 text-sm font-black text-violet-800"
            style={{ background: `conic-gradient(#6f35b5 ${profileCompletion}%, #e2e8f0 0)` }}
            aria-label={`${profileCompletion}% profile details completed`}
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-white">{profileCompletion}%</span>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-violet-50 text-violet-700">
            <Wallet size={19} />
          </span>
          <div>
            <h2 className="text-lg font-black text-slate-950">Account details</h2>
            <p className="text-xs text-slate-500">Private payout account</p>
          </div>
        </div>
        <form onSubmit={onSavePayout} className="space-y-3">
          <label className="block text-xs font-bold text-slate-700">
            Bank name
            <input
              type="text"
              required
              maxLength={100}
              list="rider-bank-options"
              autoComplete="organization"
              value={payoutForm.bankName}
              onChange={event => onPayoutChange('bankName', event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-violet-600 focus:bg-white"
            />
            <datalist id="rider-bank-options">
              {[
                'Access Bank', 'Ecobank Nigeria', 'Fidelity Bank', 'First Bank of Nigeria',
                'First City Monument Bank', 'Guaranty Trust Bank', 'Keystone Bank',
                'Kuda Bank', 'Moniepoint MFB', 'OPay', 'PalmPay', 'Polaris Bank',
                'Providus Bank', 'Stanbic IBTC Bank', 'Sterling Bank', 'Union Bank',
                'United Bank for Africa', 'Wema Bank', 'Zenith Bank'
              ].map(bank => <option key={bank} value={bank} />)}
            </datalist>
          </label>
          <label className="block text-xs font-bold text-slate-700">
            10-digit account number
            <input
              type="text"
              required
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              pattern="[0-9]{10}"
              value={payoutForm.bankAccountNumber}
              onChange={event => onPayoutChange('bankAccountNumber', event.target.value.replace(/\D/g, '').slice(0, 10))}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-violet-600 focus:bg-white"
            />
          </label>
          {payoutError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{payoutError}</p>}
          {payoutNotice && <p role="status" className="rounded-xl bg-violet-50 p-3 text-xs font-semibold text-violet-700">{payoutNotice}</p>}
          <button
            type="submit"
            disabled={payoutSaving || isPreviewSession}
            className="w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPreviewSession ? 'Unavailable in preview' : payoutSaving ? 'Saving securely…' : 'Save account details'}
          </button>
        </form>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-black text-slate-950">About</h2>
          <UserRound size={19} className="text-slate-400" />
        </div>
        <dl className="divide-y divide-slate-100">
          {[
            ['Phone', currentUser.phone || 'Add a phone number to your account'],
            ['Email', currentUser.email || 'Not provided'],
            ['Operating area', currentUser.zone || 'Not provided'],
            ['Vehicle', currentUser.vehicle || currentUser.vehicleType || 'Not provided']
          ].map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-3">
              <dt className="text-sm font-semibold text-slate-500">{label}</dt>
              <dd className="break-all text-right text-sm font-bold text-slate-800">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-violet-50 text-violet-700">
            <Settings2 size={19} />
          </span>
          <div>
            <h2 className="text-lg font-black text-slate-950">Delivery preferences</h2>
            <p className="text-xs text-slate-500">Set your capacity for delivery offers</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-700">
            Maximum packages
            <input
              type="number"
              min="1"
              max="100"
              value={dispatchProfileForm.maxPackageCount}
              onChange={event => onDispatchProfileChange('maxPackageCount', event.target.value === '' ? '' : Number(event.target.value))}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Maximum load (kg)
            <input
              type="number"
              min="0.1"
              max="1000"
              step="0.1"
              value={dispatchProfileForm.maxPackageWeightKg}
              onChange={event => onDispatchProfileChange('maxPackageWeightKg', event.target.value === '' ? '' : Number(event.target.value))}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm"
            />
          </label>
        </div>
        <label className="mt-3 block text-xs font-bold text-slate-700">
          Largest package size
          <select
            value={dispatchProfileForm.maxPackageSize}
            onChange={event => onDispatchProfileChange('maxPackageSize', event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm"
          >
            <option value="">Not specified</option>
            <option value="SMALL">Small</option>
            <option value="MEDIUM">Medium</option>
            <option value="LARGE">Large</option>
          </select>
        </label>
        <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-slate-600">
          <input
            type="checkbox"
            checked={dispatchProfileForm.acceptsCrossBusinessBatches}
            onChange={event => onDispatchProfileChange('acceptsCrossBusinessBatches', event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-violet-700"
          />
          I consent to eligible batches containing deliveries from other businesses.
        </label>
        {dispatchProfileError && <p role="alert" className="mt-3 text-xs font-semibold text-rose-700">{dispatchProfileError}</p>}
        <button
          type="button"
          onClick={onSaveDispatchProfile}
          disabled={dispatchProfileSaving || isPreviewSession}
          className="mt-4 w-full rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm font-extrabold text-violet-800 disabled:opacity-50"
        >
          {dispatchProfileSaving ? 'Saving…' : 'Save delivery preferences'}
        </button>
      </section>

      <section className="rider-card rounded-2xl border border-slate-700 bg-slate-900 p-3.5">
        <h2 className="text-xs font-black uppercase tracking-wide text-slate-500">Support &amp; account</h2>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenSupport}
            className="rounded-xl bg-slate-800 px-3 py-3 text-[10px] font-extrabold text-slate-950 hover:bg-slate-700"
          >
            Dispatch support
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-3 text-[10px] font-extrabold text-rose-300 hover:bg-rose-400/20"
          >
            Sign out
          </button>
        </div>
      </section>
    </main>
  );

  return (
    <div ref={dashboardRef} className="rider-dashboard">
      <div className="rider-phone-frame">
        <div className="rider-app-screen">
          <header className="rider-top-header">
            <button
              type="button"
              onClick={() => navigateRiderSection('PROFILE')}
              className="rider-identity"
              aria-label="Open rider profile"
            >
              <span className="rider-avatar">
                {initials(currentUser.name)}
                <i className={currentUser.isAvailable ? 'is-online' : ''} />
              </span>
              <span className="rider-identity-copy">
                <span className="rider-identity-name">{currentUser.name || 'Rider'}</span>
                <span className="rider-identity-zone">{currentUser.zone || currentUser.orgName || 'Rider dashboard'}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleAvailability}
              disabled={availabilitySaving}
              aria-pressed={currentUser.isAvailable === true}
              className={`rider-availability ${currentUser.isAvailable ? 'is-available' : ''}`}
            >
              <i />
              <span>{availabilitySaving ? 'UPDATING' : currentUser.isAvailable ? 'ONLINE' : 'OFFLINE'}</span>
            </button>

            <div className="rider-header-actions">
              <button
                type="button"
                onClick={() => navigateRiderSection('EARNINGS')}
                className="rider-earnings-badge"
                aria-label={`Recorded earnings today: ${formatNgn(earnings.todayRecordedNgn)}`}
              >
                {formatNgn(earnings.todayRecordedNgn)}
              </button>
              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                className="rider-notifications-button"
                aria-label={offers.length || unreadNotificationCount
                  ? `Dispatch alerts, ${offers.length} new offers and ${unreadNotificationCount} unread notifications`
                  : 'Dispatch alerts'}
              >
                <Bell size={16} aria-hidden="true" />
                {(offers.length > 0 || unreadNotificationCount > 0) && <i aria-hidden="true" />}
              </button>
            </div>
          </header>

          <div className="rider-screen-content">
      {offers.length > 0 && page === 'TRACKING' && (
        <div
          role="status"
          aria-live="polite"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="text-xs font-black text-amber-950">
              {offers.length} new delivery offer{offers.length === 1 ? '' : 's'}
            </p>
            <p className="text-[10px] text-amber-800">
              {activeRoutes.length > 0
                ? 'Review new offers while your current deliveries stay on route.'
                : 'Review the route before accepting.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateRiderSection('RIDES')}
            className="shrink-0 rounded-xl bg-violet-700 px-3 py-2 text-[10px] font-extrabold text-white"
          >
            Review offers
          </button>
        </div>
      )}
      {page === 'PROFILE'
        ? renderProfile()
        : page === 'EARNINGS'
          ? renderEarnings()
          : page === 'RIDES'
            ? renderRides()
            : page === 'TRACKING'
              ? renderTracking()
            : (
        <main className="rider-main rider-home-content mx-auto w-full space-y-4 px-3 pb-6 pt-3 sm:px-4">
          <section className="rider-home-intro flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-violet-700">Rider workspace</p>
              <h1 className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl">Good day, {currentUser.name || 'Rider'}</h1>
              <p className="mt-1 text-sm text-slate-500">Your rides, live location and dispatch conversations in one place.</p>
            </div>
            <button
              type="button"
              onClick={() => navigateRiderSection('PROFILE')}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-extrabold text-violet-800 shadow-sm ring-1 ring-slate-200 hover:bg-violet-50"
            >
              <UserRound size={16} /> View profile <ChevronRight size={15} />
            </button>
          </section>

          <section className="rider-home-stats grid grid-cols-2 gap-3 lg:grid-cols-3">
            <article className="rounded-2xl border border-violet-100 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-violet-800">
                <CheckCircle2 size={17} />
                <p className="text-[10px] font-extrabold uppercase tracking-wide">Trips today</p>
              </div>
              <p className="mt-2 text-3xl font-black text-slate-950">{deliveredToday}</p>
              <p className="mt-1 text-[11px] text-slate-500">Completed deliveries</p>
            </article>
            <article className="rounded-2xl border border-violet-100 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-violet-800">
                <Package size={17} />
                <p className="text-[10px] font-extrabold uppercase tracking-wide">On your route</p>
              </div>
              <p className="mt-2 text-3xl font-black text-slate-950">{activeRoutes.length}</p>
              <p className="mt-1 text-[11px] text-slate-500">Active delivery stops</p>
            </article>
            <article className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-1">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Offer status</p>
                  <p className="mt-1 text-lg font-black text-slate-950">
                    {offers.length ? `${offers.length} new offer${offers.length === 1 ? '' : 's'}` : currentUser.isAvailable ? 'Available' : 'Unavailable'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={currentUser.isAvailable === true}
                  onClick={onToggleAvailability}
                  disabled={availabilitySaving}
                  className={`rounded-full px-4 py-2 text-xs font-extrabold disabled:opacity-50 ${
                    currentUser.isAvailable
                      ? 'bg-violet-100 text-violet-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {availabilitySaving ? 'Updating…' : currentUser.isAvailable ? 'Available' : 'Go available'}
                </button>
              </div>
            </article>
          </section>
          <section className="rider-home-quick-actions rider-quick-actions" aria-label="Quick actions">
            <button type="button" onClick={() => navigateRiderSection('ROUTES')}>
              <Package size={16} aria-hidden="true" />
              <span>My deliveries</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => navigateRiderSection('TRACKING')}>
              <MapIcon size={16} aria-hidden="true" />
              <span>Live map</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
            <button type="button" onClick={onOpenSupport}>
              <MessageSquare size={16} aria-hidden="true" />
              <span>Contact support</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </section>
          <section className="rider-home-split grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
            <article id="rider-live-tracking" className="rider-map-card scroll-mt-24 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
                <div>
                  <h2 className="text-sm font-black text-slate-950">Live tracking</h2>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {selectedRide ? `Following ${selectedRide.name || 'your selected delivery'}` : 'Your current position and assigned route'}
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-extrabold ${
                  gpsActive && gpsStatus === 'Sharing live location'
                    ? 'bg-violet-50 text-violet-700'
                    : 'bg-slate-100 text-slate-600'
                }`}>
                  <Radio size={13} className={gpsActive && gpsStatus === 'Sharing live location' ? 'animate-pulse' : ''} />
                  {gpsStatus}
                </span>
              </div>
              <div className="rider-map-content h-[300px] sm:h-[390px]">{mapContent}</div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 sm:px-5">
                <p className="max-w-xl text-[11px] leading-relaxed text-slate-500">
                  Share your live location so dispatch can follow your route. Keep this page open while sharing.
                </p>
                <button
                  type="button"
                  aria-pressed={gpsActive}
                  disabled={isPreviewSession}
                  onClick={onToggleGps}
                  className={`rounded-xl px-4 py-2.5 text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    isPreviewSession
                      ? 'bg-slate-100 text-slate-500'
                      : gpsActive ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-violet-700 text-white hover:bg-violet-800'
                  }`}
                >
                  {isPreviewSession ? 'Preview only' : gpsActive ? 'Stop sharing' : 'Share live location'}
                </button>
              </div>
              {gpsError && (
                <div
                  role={isPreviewSession ? 'status' : 'alert'}
                  className={`mx-4 mb-4 rounded-2xl border p-3 text-xs leading-relaxed sm:mx-5 ${
                    isPreviewSession
                      ? 'border-slate-200 bg-slate-50 text-slate-600'
                      : 'border-amber-200 bg-amber-50 text-amber-950'
                  }`}
                >
                  <p className="font-extrabold">{isPreviewSession ? 'Preview mode' : gpsStatus}</p>
                  <p className="mt-1">{gpsError}</p>
                  {!isPreviewSession && gpsActive && <p className="mt-1 font-semibold">The app will keep trying while this page stays open.</p>}
                </div>
              )}
            </article>

            <aside className="rider-bottom-sheet space-y-4">
              {!currentUser.isAvailable && (
                <section className="rider-card rounded-2xl border border-slate-700 bg-slate-900 p-3 text-center">
                  <h2 className="text-sm font-black text-slate-950">You&apos;re currently offline</h2>
                  <p className="mt-1 text-[11px] text-slate-500">Go online to receive new delivery offers.</p>
                  <button
                    type="button"
                    onClick={onToggleAvailability}
                    disabled={availabilitySaving}
                    className="mt-3 w-full rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    {availabilitySaving ? 'Updating…' : 'Go online now'}
                  </button>
                </section>
              )}
              {availabilityError && (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
                  {availabilityError}
                </p>
              )}
              {routeStatus !== 'IDLE' && (
                <section className="rounded-3xl border border-violet-100 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-wide text-violet-700">Assigned route</p>
                      <h2 className="mt-1 text-lg font-black text-slate-950">
                        {routeStatus === 'PENDING' ? 'Review your new route' : routeStatus === 'ACCEPTED' ? 'Route accepted' : 'Journey in progress'}
                      </h2>
                    </div>
                    <span className="rounded-full bg-violet-50 px-3 py-1 text-[10px] font-bold text-violet-800">
                      {routes.length} stop{routes.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {routeStatus === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() => onSetRouteStatus('ACCEPTED')}
                      className="mt-3 w-full rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white hover:bg-violet-800"
                    >
                      Accept route
                    </button>
                  )}
                  {routeStatus === 'ACCEPTED' && (
                    <button
                      type="button"
                      onClick={() => {
                        onSetRouteStatus('IN_PROGRESS');
                        if (activeRoutes[0]) onOpenNavigation(activeRoutes[0]);
                      }}
                      className="mt-3 w-full rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white hover:bg-violet-800"
                    >
                      Start journey
                    </button>
                  )}
                </section>
              )}

              {offers.length > 0 && (
                <section className="rounded-3xl border border-amber-200 bg-amber-50/70 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-wide text-amber-800">Incoming rides</p>
                      <p className="mt-1 text-sm font-black text-slate-950">{offers.length} request{offers.length === 1 ? '' : 's'} waiting</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateRiderSection('RIDES')}
                      className="rounded-xl bg-violet-700 px-3 py-2.5 text-[10px] font-extrabold text-white"
                    >
                      Review rides
                    </button>
                  </div>
                </section>
              )}

              {selectedRide && (
                <section id="rider-selected-ride" className="rider-card scroll-mt-3 rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-extrabold uppercase tracking-wide text-violet-700">
                        {COMPLETED_STATUSES.has(getStatus(selectedRide)) ? 'Completed delivery' : 'Current delivery'}
                      </p>
                      <h2 className="mt-1 truncate text-sm font-black text-slate-950">{selectedRide.name || 'Delivery'}</h2>
                    </div>
                    <span className="shrink-0 rounded-full bg-violet-50 px-2 py-1 text-[9px] font-extrabold text-violet-800">
                      {getStatus(selectedRide).replaceAll('_', ' ')}
                    </span>
                  </div>
                  <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-600">
                    <MapPin size={13} className="mt-0.5 shrink-0 text-violet-700" />
                    {selectedRide.address || 'Delivery address not provided'}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    Pickup: {selectedRide.pickupAddress || selectedRide.pickupLocation || 'Not provided'}
                  </p>
                  {rideAdminPhone && (
                    <a href={`tel:${rideAdminPhone}`} className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-bold text-violet-700">
                      <Phone size={12} /> Call {rideAdmin?.name || 'dispatch'}
                    </a>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenNavigation(selectedRide)}
                      className="rounded-lg border border-slate-600 px-3 py-2 text-[10px] font-extrabold text-slate-700"
                    >
                      Open navigation
                    </button>
                    {selectedRide.dispatchStatus === 'HEADING_TO_PICKUP' && (
                      <button
                        type="button"
                        onClick={() => onConfirmPickup(selectedRide)}
                        className="rounded-lg bg-amber-100 px-3 py-2 text-[10px] font-extrabold text-amber-900"
                      >
                        Confirm pickup
                      </button>
                    )}
                    {!TERMINAL_STATUSES.has(getStatus(selectedRide)) && (
                      <button
                        type="button"
                        onClick={() => onMarkDelivered(selectedRide)}
                        className="rounded-lg bg-violet-700 px-3 py-2 text-[10px] font-extrabold text-white"
                      >
                        Complete delivery
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setChatOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[10px] font-extrabold text-violet-800"
                    >
                      <MessageSquare size={13} aria-hidden="true" />
                      Chat with dispatch
                    </button>
                  </div>
                  {chatOpen && (
                    <div className="mt-3">
                      <DeliveryChatPanel
                        key={selectedRide.id}
                        deliveryId={selectedRide.id}
                        currentUserId={currentUser.id}
                        request={request}
                        autoOpen
                        fullPage
                        fullScreenOnOpen
                        onClose={closeChat}
                        conversationTitle={`Chat with ${rideAdmin?.name || selectedRide.orgName || 'dispatch admin'}`}
                        isDarkMode={isDarkMode}
                      />
                    </div>
                  )}
                </section>
              )}

              <section id="rider-deliveries" className="scroll-mt-24 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-black text-slate-950">Your deliveries</h2>
                    <p className="mt-1 text-[11px] text-slate-500">Choose a ride to see its route and contact dispatch.</p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{routes.length}</span>
                </div>
                {sortedRoutes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-5 text-center">
                    <Package className="mx-auto h-7 w-7 text-slate-300" />
                    <p className="mt-2 text-xs font-bold text-slate-700">No assigned deliveries yet</p>
                    <p className="mt-1 text-[10px] text-slate-500">New offers will appear here when dispatch sends them.</p>
                  </div>
                ) : (
                  <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                    {sortedRoutes.map((stop, index) => {
                      const status = getStatus(stop);
                      const active = !TERMINAL_STATUSES.has(status);
                      const selected = selectedRide?.id === stop.id;
                      return (
                        <button
                          key={stop.id}
                          type="button"
                          onClick={() => openRide(stop)}
                          aria-pressed={selected}
                          className={`w-full rounded-2xl border p-3 text-left transition ${
                            selected ? 'border-violet-300 bg-violet-50' : 'border-slate-100 bg-slate-50 hover:border-slate-200'
                          }`}
                        >
                          <span className="flex items-start justify-between gap-2">
                            <span className="flex min-w-0 items-start gap-2.5">
                              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px] font-black ${
                                active ? 'bg-violet-700 text-white' : 'bg-amber-100 text-amber-900'
                              }`}>
                                {stop.routeSequence ?? stop.routeOrder ?? index + 1}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-extrabold text-slate-900">{stop.name || 'Delivery'}</span>
                                <span className="mt-1 flex items-start gap-1 text-[10px] leading-relaxed text-slate-500">
                                  <MapPin size={12} className="mt-0.5 shrink-0" />
                                  <span>{stop.address || 'Address not provided'}</span>
                                </span>
                              </span>
                            </span>
                            <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${
                              active ? 'bg-violet-50 text-violet-800' : 'bg-amber-50 text-amber-800'
                            }`}>
                              {status.replaceAll('_', ' ')}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </aside>
          </section>

          {selectedRide && (
            <section id="rider-ride-details" className="rider-ride-details scroll-mt-24 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold uppercase tracking-wide text-violet-700">Selected delivery</p>
                  <h2 className="mt-1 truncate text-lg font-black text-slate-950">{selectedRide.name || 'Delivery'}</h2>
                  <p className="mt-1 flex items-start gap-1.5 text-xs leading-relaxed text-slate-600">
                    <MapPin size={15} className="mt-0.5 shrink-0 text-violet-700" />
                    {selectedRide.address || 'Delivery address not provided'}
                  </p>
                </div>
                {rideAdminPhone ? (
                  <a
                    href={`tel:${rideAdminPhone}`}
                    className="inline-flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-xs font-extrabold text-violet-800 hover:bg-violet-100"
                  >
                    <Phone size={15} /> Call {rideAdmin?.name || 'dispatch'}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => document.getElementById('rider-ride-chat')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    className="inline-flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-xs font-extrabold text-violet-800 hover:bg-violet-100"
                  >
                    <Phone size={15} /> Call dispatch from chat
                  </button>
                )}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl bg-slate-50 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Pickup</p>
                  <p className="mt-1 text-xs font-semibold text-slate-800">{selectedRide.pickupAddress || selectedRide.pickupLocation || 'Pickup details not provided'}</p>
                </div>
                <div className="rounded-2xl bg-slate-50 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Dispatch admin</p>
                  <p className="mt-1 text-xs font-semibold text-slate-800">
                    {rideAdmin?.name || selectedRide.orgName || currentUser.orgName || 'Your dispatch admin'}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => document.getElementById('rider-live-tracking')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="inline-flex items-center gap-2 rounded-xl border border-violet-100 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-800 hover:bg-violet-100"
                >
                  <MapPin size={15} /> Show on live map
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNavigation(selectedRide)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <MapPin size={15} /> Open route navigation
                </button>
                {selectedRide.dispatchStatus === 'HEADING_TO_PICKUP' && (
                  <button
                    type="button"
                    onClick={() => onConfirmPickup(selectedRide)}
                    className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-200"
                  >
                    Confirm pickup
                  </button>
                )}
                {!['DELIVERED', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(getStatus(selectedRide)) && (
                  <button
                    type="button"
                    onClick={() => onMarkDelivered(selectedRide)}
                    className="rounded-xl bg-violet-700 px-3 py-2 text-xs font-extrabold text-white hover:bg-violet-800"
                  >
                    Complete delivery
                  </button>
                )}
              </div>
              <div id="rider-ride-chat" className="mt-4 scroll-mt-24">
                <DeliveryChatPanel
                  key={selectedRide.id}
                  deliveryId={selectedRide.id}
                  currentUserId={currentUser.id}
                  request={request}
                  autoOpen
                  fullPage
                  conversationTitle={`Chat with ${rideAdmin?.name || selectedRide.orgName || 'dispatch admin'}`}
                  isDarkMode={isDarkMode}
                />
              </div>
            </section>
          )}
        </main>
      )}
          </div>

      {cashoutOpen && (
        <div className="rider-dialog-backdrop">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="rider-cashout-title"
            className="rider-dialog w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-violet-700">Wallet</p>
                <h2 id="rider-cashout-title" className="mt-1 text-xl font-black text-slate-950">Cashout setup</h2>
              </div>
              <button
                type="button"
                onClick={() => setCashoutOpen(false)}
                aria-label="Close cashout setup"
                className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className="mt-3 rounded-2xl border border-violet-100 bg-violet-50 p-3 text-xs leading-relaxed text-violet-900">
              This is a preview of the cashout flow. Wallet services are not connected, so no funds will be moved and no request will be submitted.
            </p>
            <label htmlFor="rider-cashout-amount" className="mt-4 block text-xs font-bold text-slate-700">
              Cashout amount (NGN)
              <input
                id="rider-cashout-amount"
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={cashoutAmount}
                onChange={event => setCashoutAmount(event.target.value)}
                placeholder="Enter amount"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-violet-600 focus:bg-white"
              />
            </label>
            <div className="mt-3 rounded-2xl border border-slate-200 p-3">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Payout destination</p>
              <p className="mt-1 text-sm font-bold text-slate-900">{payoutForm.bankName || 'No payout account saved'}</p>
              <p className="mt-1 text-xs text-slate-500">{payoutAccountLabel}</p>
              {!payoutAccountNumber && (
                <button
                  type="button"
                  onClick={() => {
                    setCashoutOpen(false);
                    navigateRiderSection('PROFILE');
                  }}
                  className="mt-2 text-xs font-extrabold text-violet-800 underline"
                >
                  Add payout account
                </button>
              )}
            </div>
            <button
              type="button"
              disabled
              className="mt-4 w-full rounded-xl bg-violet-700 px-4 py-3 text-sm font-extrabold text-white opacity-50"
            >
              Cashout will be enabled soon
            </button>
            <button
              type="button"
              onClick={() => setCashoutOpen(false)}
              className="mt-2 w-full rounded-xl px-4 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              Close
            </button>
          </section>
        </div>
      )}

      {notificationsOpen && (
        <div className="rider-dialog-backdrop rider-notifications-backdrop">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="rider-notifications-title"
            className="rider-dialog w-full max-w-md rounded-3xl bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="rider-notifications-title" className="text-sm font-black text-slate-950">Dispatch alerts</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (!notificationSoundsEnabled) void enableNotificationSound();
                    setNotificationSoundsEnabled(enabled => !enabled);
                  }}
                  aria-pressed={notificationSoundsEnabled}
                  aria-label={notificationSoundsEnabled ? 'Mute notification sounds' : 'Enable notification sounds'}
                  className="grid h-9 w-9 place-items-center rounded-full bg-violet-50 text-violet-700 hover:bg-violet-100"
                  title={notificationSoundsEnabled ? 'Mute notification sounds' : 'Enable notification sounds'}
                >
                  {notificationSoundsEnabled
                    ? <Volume2 size={17} aria-hidden="true" />
                    : <VolumeX size={17} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="rounded-lg px-3 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100"
                >
                  Close
                </button>
              </div>
            </div>
            {notificationError && (
              <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">
                {notificationError}
              </p>
            )}
            {offers.length > 0 && (
              <section className="mb-4 space-y-2" aria-label="New ride offers">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">New ride offers</h3>
                {offers.map(offer => (
                  <article key={offer.id} className="rounded-2xl border border-violet-100 bg-violet-50 p-3">
                    <p className="text-xs font-extrabold text-slate-900">{offer.businessName || 'New delivery offer'}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      {offer.stop?.pickupAddress || 'Pickup not provided'} → {offer.stop?.address || 'Drop-off not provided'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationsOpen(false);
                        openOffer(offer);
                      }}
                      className="mt-2 text-[10px] font-extrabold text-violet-800 underline"
                    >
                      View offer
                    </button>
                  </article>
                ))}
              </section>
            )}
            <section className="space-y-2" aria-label="Recent ride, chat, and call notifications">
              <h3 className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Recent activity</h3>
              {visibleDispatchNotifications.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 p-4 text-xs text-slate-500">
                  {offers.length ? 'No recent ride, chat, or call updates.' : 'No new dispatch offers or activity.'}
                </p>
              ) : (
                visibleDispatchNotifications.slice(0, 8).map(notification => (
                  <button
                    key={notification.notification_id}
                    type="button"
                    onClick={() => openRiderNotification(notification)}
                    className={`block w-full rounded-2xl border p-3 text-left ${
                      notification.read_at
                        ? 'border-slate-100 bg-white'
                        : 'border-violet-200 bg-violet-50'
                    }`}
                    aria-label={`Open ${riderNotificationTitle(notification.notification_type)}`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <strong className="text-xs font-extrabold text-slate-900">
                        {riderNotificationTitle(notification.notification_type)}
                      </strong>
                      {!notification.read_at && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-violet-600" aria-label="Unread" />}
                    </span>
                    <span className="mt-1 block text-[10px] leading-relaxed text-slate-600">
                      {notification.notification_type === 'OFFER_RECEIVED'
                        ? 'A new delivery offer is ready for you to review.'
                        : notification.notification_type === 'INCOMING_CALL'
                          ? 'Tap to open the delivery and answer the call.'
                          : notification.notification_type === 'OFFER_TAKEN'
                            ? 'Another rider accepted this delivery, so it has been removed from your incoming offers.'
                          : notification.notification_type === 'DELIVERY_MESSAGE'
                            ? 'Tap to open your chat with dispatch.'
                            : notification.payload?.status
                              ? `Ride status: ${String(notification.payload.status).replaceAll('_', ' ').toLowerCase()}.`
                              : 'Tap to view this delivery update.'}
                    </span>
                    <span className="mt-1 block text-[9px] text-slate-400">
                      {new Date(notification.created_at).toLocaleString()}
                    </span>
                  </button>
                ))
              )}
            </section>
          </section>
        </div>
      )}

      <nav className="rider-bottom-nav" aria-label="Rider navigation">
        {RIDER_SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            onClick={() => navigateRiderSection(id)}
            aria-current={page === id || (id === 'RIDES' && page === 'TRACKING') ? 'page' : undefined}
            aria-label={label}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {deliveryCompletion && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-0 sm:p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="rider-trip-complete-title"
            className="flex h-full w-full max-w-[480px] flex-col overflow-y-auto bg-white px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-5 text-slate-950 sm:max-h-[90dvh] sm:rounded-3xl sm:p-7 sm:shadow-2xl"
          >
            <header className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  onDismissDeliveryCompletion();
                  navigateRiderSection('HOME');
                }}
                aria-label="Back to rider dashboard"
                className="grid h-10 w-10 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
              >
                <ArrowLeft size={20} aria-hidden="true" />
              </button>
              <p className="text-sm font-bold text-slate-700">Complete</p>
              <span className="h-10 w-10" aria-hidden="true" />
            </header>

            <div className="mx-auto mt-10 w-full max-w-sm text-center sm:mt-12">
              <CheckCircle2 className="mx-auto h-12 w-12 text-violet-700" aria-hidden="true" />
              <h1 id="rider-trip-complete-title" className="mt-4 text-2xl font-black text-slate-950 sm:text-3xl">
                Trip complete
              </h1>
              <p className="mt-2 text-sm text-slate-500">
                Great ride, {String(currentUser.name || 'Rider').trim().split(/\s+/)[0]}
              </p>

              <div className="mt-8 rounded-3xl bg-slate-100 px-5 py-7">
                <p className="text-sm font-semibold text-slate-500">You earned this trip</p>
                <p className="mt-3 text-3xl font-black text-violet-800">
                  {getRecordedRiderEarnings(deliveryCompletion.stop) === null
                    ? '—'
                    : formatNgn(getRecordedRiderEarnings(deliveryCompletion.stop))}
                </p>
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  {getRecordedRiderEarnings(deliveryCompletion.stop) === null
                    ? 'Earnings are not recorded for this delivery.'
                    : 'Recorded rider earnings for this delivery.'}
                </p>
              </div>

              {nextCompletionRide && (
                <div className="mt-5 rounded-2xl border border-slate-200 p-4 text-left">
                  <p className="text-[10px] font-extrabold uppercase tracking-wide text-violet-700">Next ride</p>
                  <p className="mt-1 text-sm font-bold text-slate-900">
                    {nextCompletionRide.name || nextCompletionRide.address || 'Assigned delivery'}
                  </p>
                  {nextCompletionRide.address && nextCompletionRide.name && (
                    <p className="mt-1 text-xs text-slate-500">{nextCompletionRide.address}</p>
                  )}
                </div>
              )}
            </div>

            <div className="mt-auto w-full pt-8">
              <button
                type="button"
                onClick={continueAfterDelivery}
                className="w-full rounded-xl bg-violet-700 px-4 py-4 text-sm font-extrabold text-white hover:bg-violet-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700"
              >
                {nextCompletionRide ? 'Continue with next ride' : 'Go online again'}
              </button>
            </div>
          </section>
        </div>
      )}
          <div className="rider-home-indicator" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

export default RiderDashboard;
