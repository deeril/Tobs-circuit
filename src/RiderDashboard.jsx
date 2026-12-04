import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bike, CheckCircle2, ChevronRight, Clock3, LogOut, MapPin,
  Map as MapIcon, MessageSquare, Navigation, Package, Phone, Radio, Settings2,
  UserRound, Wallet
} from 'lucide-react';
import DeliveryChatPanel from './DeliveryChatPanel.jsx';
import { countCompletedTripsToday } from './rider-dashboard-utils.js';
import './RiderDashboard.css';

const TERMINAL_STATUSES = new Set([
  'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
]);

function getStatus(stop) {
  return String(stop.dispatchStatus || stop.status || 'ASSIGNED').toUpperCase();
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

function RiderDashboard({
  currentUser,
  logoUrl,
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
  routeStatus,
  respondingOfferId,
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
  const [page, setPage] = useState('DASHBOARD');
  const [mobileSection, setMobileSection] = useState('DASHBOARD');
  const dashboardRef = useRef(null);
  const deliveredToday = countCompletedTripsToday(routes, now);
  const activeRoutes = useMemo(() => routes.filter(stop => !TERMINAL_STATUSES.has(getStatus(stop))), [routes]);
  const selectedRide = routes.find(stop => stop.id === selectedStopId) || activeRoutes[0] || null;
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

  const navigateRiderSection = section => {
    setMobileSection(section);
    setPage(section === 'PROFILE' ? 'PROFILE' : 'DASHBOARD');
    window.setTimeout(() => {
      if (section === 'ROUTES' || section === 'TRACKING') {
        document.getElementById(section === 'ROUTES' ? 'rider-deliveries' : 'rider-live-tracking')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        dashboardRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 0);
  };

  const openRide = stop => {
    setMobileSection('ROUTES');
    onSelectStop(stop);
    window.setTimeout(() => {
      document.getElementById('rider-ride-details')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const renderProfile = () => (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-8 pt-5 sm:px-6">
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
    </main>
  );

  return (
    <div ref={dashboardRef} className="rider-dashboard min-h-0 flex-1 overflow-y-auto bg-[#f7f5f9] text-slate-950">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img src={logoUrl} alt="DropLag" className="h-9 w-12 object-contain" />
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-slate-950">DropLag Rider</p>
              <p className="truncate text-[11px] font-medium text-slate-500">{currentUser.orgName || 'Rider dashboard'}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenSupport}
              className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label="Customer Care chat"
              title="Customer Care chat"
            >
              <MessageSquare size={18} />
            </button>
            <button
              type="button"
              onClick={() => navigateRiderSection(page === 'PROFILE' ? 'DASHBOARD' : 'PROFILE')}
              className={`flex h-10 items-center gap-2 rounded-full border px-3 text-xs font-extrabold ${
                page === 'PROFILE'
                  ? 'border-violet-200 bg-violet-50 text-violet-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <UserRound size={16} />
              <span className="hidden sm:inline">{page === 'PROFILE' ? 'Dashboard' : 'Profile'}</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Log out"
              title="Log out"
              className="grid h-10 w-10 place-items-center rounded-full border border-rose-100 text-rose-600 hover:bg-rose-50"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </header>

      {page === 'PROFILE' ? renderProfile() : (
        <main className="mx-auto w-full max-w-6xl space-y-5 px-4 pb-8 pt-5 sm:px-6">
          <section className="flex flex-wrap items-end justify-between gap-3">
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

          <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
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
          <section className="rider-quick-actions" aria-label="Quick actions">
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
          <section className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
            <article id="rider-live-tracking" className="scroll-mt-24 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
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
              <div className="h-[300px] sm:h-[390px]">{mapContent}</div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 sm:px-5">
                <p className="max-w-xl text-[11px] leading-relaxed text-slate-500">
                  Share your live location so dispatch can follow your route. Keep this page open while sharing.
                </p>
                <button
                  type="button"
                  aria-pressed={gpsActive}
                  onClick={onToggleGps}
                  className={`rounded-xl px-4 py-2.5 text-xs font-extrabold transition ${
                    gpsActive ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-violet-700 text-white hover:bg-violet-800'
                  }`}
                >
                  {gpsActive ? 'Stop sharing' : 'Share live location'}
                </button>
              </div>
              {gpsError && (
                <div role="alert" className="mx-4 mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950 sm:mx-5">
                  <p className="font-extrabold">{gpsStatus}</p>
                  <p className="mt-1">{gpsError}</p>
                  {gpsActive && <p className="mt-1 font-semibold">The app will keep trying while this page stays open.</p>}
                </div>
              )}
            </article>

            <aside className="space-y-4">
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
                      onClick={() => onSetRouteStatus('IN_PROGRESS')}
                      className="mt-3 w-full rounded-xl bg-violet-700 px-4 py-3 text-xs font-extrabold text-white hover:bg-violet-800"
                    >
                      Start journey
                    </button>
                  )}
                </section>
              )}

              {offers.length > 0 && (
                <section className="space-y-3 rounded-3xl border border-amber-200 bg-amber-50/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-black text-amber-950">New delivery offers</h2>
                    <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-amber-800">{offers.length}</span>
                  </div>
                  {offers.map(offer => (
                    <article key={offer.id} className="rounded-2xl border border-amber-100 bg-white p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-extrabold text-slate-900">{offer.businessName || 'Dispatch offer'}</p>
                          <p className="mt-1 text-[10px] leading-relaxed text-slate-600">
                            {offer.stop?.pickupAddress || 'Pickup not provided'} <span className="font-bold text-violet-700">→</span> {offer.stop?.address || 'Drop-off not provided'}
                          </p>
                        </div>
                        <Clock3 size={15} className="mt-0.5 shrink-0 text-amber-700" />
                      </div>
                      {offer.stop?.riderEarningsNgn !== null && offer.stop?.riderEarningsNgn !== undefined && (
                        <p className="mt-2 text-xs font-extrabold text-violet-800">
                          NGN {Number(offer.stop.riderEarningsNgn).toLocaleString()}
                        </p>
                      )}
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={respondingOfferId === offer.id}
                          onClick={() => onRespondToOffer(offer, 'accept')}
                          className="rounded-xl bg-violet-700 px-3 py-2 text-[10px] font-extrabold text-white disabled:opacity-50"
                        >
                          {respondingOfferId === offer.id ? 'Please wait…' : 'Accept'}
                        </button>
                        <button
                          type="button"
                          disabled={respondingOfferId === offer.id}
                          onClick={() => onRespondToOffer(offer, 'reject')}
                          className="rounded-xl border border-slate-200 px-3 py-2 text-[10px] font-extrabold text-slate-700 disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </div>
                    </article>
                  ))}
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
            <section id="rider-ride-details" className="scroll-mt-24 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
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
                />
              </div>
            </section>
          )}
        </main>
      )}

      <nav className="rider-mobile-nav sticky bottom-0 z-20 border-t border-slate-200 bg-white/95 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur sm:hidden" aria-label="Rider navigation">
        {[
          { id: 'DASHBOARD', label: 'Home', icon: Bike },
          { id: 'ROUTES', label: 'Deliveries', icon: Navigation },
          { id: 'TRACKING', label: 'Map', icon: MapIcon },
          { id: 'PROFILE', label: 'Profile', icon: UserRound }
        ].map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            onClick={() => navigateRiderSection(id)}
            aria-current={mobileSection === id ? 'page' : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export default RiderDashboard;
