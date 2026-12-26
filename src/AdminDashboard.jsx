import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  CheckCircle2,
  CreditCard,
  ChevronLeft,
  ChevronDown,
  Eye,
  ExternalLink,
  LayoutDashboard,
  MapPin,
  Menu,
  MessageSquare,
  Moon,
  Package,
  Plus,
  Phone,
  Radio,
  Route,
  Search,
  Settings,
  Sun,
  Truck,
  Users,
  X
} from 'lucide-react';
import { ADMIN_NAV_ITEMS } from './adminNavigation.js';
import DirectDriverChatPanel from './DirectDriverChatPanel.jsx';
import DeliveryChatPanel from './DeliveryChatPanel.jsx';
import NotificationSoundSettings from './NotificationSoundSettings.jsx';
import { getHistoryRiderId } from './history-rider.js';
import { getRiderTrackingStop } from './history-tracking.js';
import { getRiderAvailabilitySummary } from '../server/dispatch-route-capacity.js';
import './AdminDashboard.css';

const FAILED_STATUSES = new Set(['FAILED', 'UNDELIVERED', 'DELIVERY_FAILED']);
const DELIVERED_STATUSES = new Set(['DELIVERED', 'COMPLETED']);
const isDelivered = stop => [stop.dispatchStatus, stop.status].some(status =>
  DELIVERED_STATUSES.has(String(status || '').toUpperCase())
);
const isFailed = stop => FAILED_STATUSES.has(
  String(stop.dispatchStatus || stop.status || '').toUpperCase()
);
const getStopDate = stop => stop.deliveredAt || stop.failedAt || stop.createdAt || stop.createdOn || null;

function getRecentSortTime(stop) {
  const value = stop.updatedAt || stop.createdAt || stop.createdOn || stop.deliveredAt || stop.failedAt;
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function groupStopsByRider(stops, drivers) {
  const groups = new Map();
  stops.forEach(stop => {
    const riderId = getHistoryRiderId(stop);
    const key = riderId || 'UNASSIGNED';
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        riderId,
        rider: drivers.find(driver => driver.id === riderId) || null,
        stops: []
      });
    }
    groups.get(key).stops.push(stop);
  });
  return [...groups.values()]
    .map(group => ({
      ...group,
      stops: [...group.stops].sort((a, b) => getRecentSortTime(b) - getRecentSortTime(a))
    }))
    .sort((a, b) => getRecentSortTime(b.stops[0]) - getRecentSortTime(a.stops[0]));
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatRelativeTime(value, now) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function getRiderVehicleSummary(rider) {
  const type = String(rider.vehicleType || '').replaceAll('_', ' ').toLowerCase()
    .replace(/\b\w/g, letter => letter.toUpperCase());
  const vehicle = String(rider.vehicle || '');
  const details = vehicle && type && vehicle.toLowerCase() !== type.toLowerCase()
    ? [type, vehicle]
    : [vehicle || type];
  return details.filter(Boolean).join(' · ') || rider.zone || 'Delivery rider';
}

function getStatusLabel(status) {
  const normalized = String(status || '').toUpperCase();
  if (isDelivered({ status: normalized })) return 'Delivered';
  if (isFailed({ status: normalized })) return 'Failed';
  if (normalized === 'IN_PROGRESS') return 'In progress';
  return 'Pending';
}

function getStopStatusLabel(stop) {
  return isDelivered(stop) ? 'Delivered' : getStatusLabel(stop.dispatchStatus || stop.status);
}

function getPeriodRows(stops, period, now) {
  const count = period === 'MONTHLY' ? 6 : period === 'WEEKLY' ? 7 : 7;
  const rows = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const start = new Date(now);
    if (period === 'MONTHLY') {
      start.setDate(1);
      start.setMonth(start.getMonth() - index);
    } else if (period === 'WEEKLY') {
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (index * 7));
      start.setHours(0, 0, 0, 0);
    } else {
      start.setDate(start.getDate() - index);
      start.setHours(0, 0, 0, 0);
    }

    const end = new Date(start);
    if (period === 'MONTHLY') end.setMonth(end.getMonth() + 1);
    else if (period === 'WEEKLY') end.setDate(end.getDate() + 7);
    else end.setDate(end.getDate() + 1);

    const datedStops = stops.filter(stop => {
      const value = getStopDate(stop);
      if (!value) return false;
      const timestamp = new Date(value).getTime();
      return Number.isFinite(timestamp) && timestamp >= start.getTime() && timestamp < end.getTime();
    });

    rows.push({
      label: period === 'MONTHLY'
        ? start.toLocaleDateString(undefined, { month: 'short' })
        : period === 'WEEKLY'
          ? start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
          : start.toLocaleDateString(undefined, { weekday: 'short' }),
      total: datedStops.length,
      completed: datedStops.filter(isDelivered).length,
      failed: datedStops.filter(isFailed).length,
      pending: datedStops.filter(stop => !isDelivered(stop) && !isFailed(stop)).length
    });
  }
  return rows;
}

function DeliveryChart({ stops, now }) {
  const [period, setPeriod] = useState('DAILY');
  const rows = useMemo(() => getPeriodRows(stops, period, new Date(now)), [stops, period, now]);
  const maximum = Math.max(1, ...rows.map(row => row.total));
  const series = [
    { key: 'completed', label: 'Successful', color: 'var(--dashboard-green)' },
    { key: 'failed', label: 'Failed', color: 'var(--dashboard-red)' },
    { key: 'pending', label: 'Pending', color: 'var(--dashboard-blue)' }
  ];
  const hasDatedRecords = rows.some(row => row.total > 0);

  return (
    <section className="admin-panel admin-chart-panel">
      <div className="admin-panel-heading">
        <div>
          <h2>Delivery performance</h2>
          <p>Delivery outcomes from recorded delivery dates</p>
        </div>
        <div className="admin-period-tabs" aria-label="Chart period">
          {[
            ['DAILY', 'Daily'],
            ['WEEKLY', 'Weekly'],
            ['MONTHLY', 'Monthly']
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setPeriod(value)}
              aria-pressed={period === value}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="admin-chart-summary">
        <strong>{rows.reduce((sum, row) => sum + row.total, 0)}</strong>
        <span>deliveries in selected period</span>
      </div>
      {hasDatedRecords ? (
        <div className="admin-chart" role="img" aria-label={`Delivery outcomes, ${period.toLowerCase()}`}>
          {rows.map(row => (
            <div className="admin-chart-column" key={row.label} title={`${row.label}: ${row.total} total, ${row.completed} successful, ${row.failed} failed, ${row.pending} pending`}>
              <span className="admin-chart-total">{row.total}</span>
              <div className="admin-chart-track">
                {row.total > 0 && series.map(item => (
                  row[item.key] > 0 && (
                    <span
                      key={item.key}
                      className="admin-chart-segment"
                      style={{
                        backgroundColor: item.color,
                        height: `${Math.max(3, (row[item.key] / maximum) * 100)}%`
                      }}
                    />
                  )
                ))}
              </div>
              <span className="admin-chart-label">{row.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="admin-chart-empty">Delivery trends will appear here when dated delivery records are available.</div>
      )}
      <div className="admin-chart-legend">
        {series.map(item => (
          <span key={item.key}><i style={{ backgroundColor: item.color }} />{item.label}</span>
        ))}
      </div>
    </section>
  );
}

function RecentRidesPanel({ stops, drivers, recentlyViewedIds, onNavigate, onOpenRider, onOpenRide }) {
  const recentStops = useMemo(() => {
    const viewed = recentlyViewedIds
      .map(id => stops.find(stop => stop.id === id))
      .filter(Boolean);
    const newest = [...stops].sort((a, b) => getRecentSortTime(b) - getRecentSortTime(a));
    return [...viewed, ...newest.filter(stop => !viewed.some(item => item.id === stop.id))].slice(0, 3);
  }, [stops, recentlyViewedIds]);
  const groups = groupStopsByRider(recentStops, drivers);

  return (
    <section className="admin-panel admin-recent-panel">
      <div className="admin-panel-heading">
        <div><h2>Recent rides</h2><p>Rides you recently opened and the latest fleet activity</p></div>
        <button type="button" className="admin-text-link" onClick={() => onNavigate('DELIVERIES')}>See more <ExternalLink size={14} /></button>
      </div>
      {groups.length ? (
        <div className="admin-recent-groups">
          {groups.map(group => (
            <article className="admin-rider-group" key={group.id}>
              <div className="admin-rider-group-heading">
                {group.rider ? (
                  <button type="button" onClick={() => onOpenRider(group.rider)}>
                    <span className="admin-driver-avatar">{String(group.rider.name || '?').slice(0, 1).toUpperCase()}</span>
                    <span><strong>{group.rider.name}</strong><small>View rider profile · {group.stops.length} recent {group.stops.length === 1 ? 'ride' : 'rides'}</small></span>
                  </button>
                ) : (
                  <span><strong>Unassigned rides</strong><small>{group.stops.length} recent {group.stops.length === 1 ? 'ride' : 'rides'}</small></span>
                )}
              </div>
              {group.stops.map(stop => (
                <button className="admin-recent-ride" type="button" key={stop.id} onClick={() => onOpenRide(stop)}>
                  <span><strong>{stop.name || stop.customerName || 'Delivery'}</strong><small>{stop.address || 'Destination not provided'}</small></span>
                  <span className={`admin-status-badge status-${getStopStatusLabel(stop).toLowerCase().replace(' ', '-')}`}>{getStopStatusLabel(stop)}</span>
                </button>
              ))}
            </article>
          ))}
        </div>
      ) : (
        <div className="admin-history-empty">New rides will appear here.</div>
      )}
    </section>
  );
}

function RiderHistoryProfile({ rider, stops, currentUser, request, isPreviewSession, isDarkMode, now, backLabel, onBack, onOpenRide }) {
  const riderStops = [...stops]
    .filter(stop => getHistoryRiderId(stop) === rider.id)
    .sort((a, b) => getRecentSortTime(b) - getRecentSortTime(a));
  return (
    <section className="admin-panel admin-history-panel">
      <button type="button" className="admin-history-back-button" onClick={onBack}>
        <ChevronLeft size={18} aria-hidden="true" />
        <span>Back to {backLabel}</span>
      </button>
      <div className="admin-history-profile-heading">
        <div className="admin-history-profile-avatar" aria-hidden="true">
          {String(rider.name || '?').slice(0, 1).toUpperCase()}
        </div>
        <div className="admin-history-profile-copy">
          <h2>{rider.name}</h2>
          <p>{getRiderVehicleSummary(rider)} · {riderStops.length} {riderStops.length === 1 ? 'ride' : 'rides'}</p>
        </div>
        {rider.phone && (
          <a className="admin-history-call-button" href={`tel:${rider.phone}`} aria-label={`Call ${rider.name}`}>
            <Phone size={17} aria-hidden="true" />
          </a>
        )}
        <span className={`admin-driver-status ${rider.isTracking ? 'is-online' : ''}`}><i />{rider.routeStatus === 'IN_PROGRESS' ? 'On route' : rider.isTracking ? 'Sharing location' : 'Offline'}</span>
      </div>
      {rider.isTracking && Number.isFinite(rider.lat) && Number.isFinite(rider.lng) && (
        <p className="admin-rider-location">
          <MapPin size={14} /> Current location {rider.lat.toFixed(5)}, {rider.lng.toFixed(5)}
          {rider.locationUpdatedAt ? ` · Updated ${formatRelativeTime(rider.locationUpdatedAt, now)}` : ''}
        </p>
      )}
      <div className="admin-history-list">
        {riderStops.map(stop => (
          <button className="admin-history-card" key={stop.id} type="button" onClick={() => onOpenRide(stop)}>
            <span className="admin-history-card-heading">
              <span><strong>{stop.name || stop.customerName || 'Delivery'}</strong><small>{stop.trackingId || stop.id}</small></span>
              <span className={`admin-status-badge status-${getStopStatusLabel(stop).toLowerCase().replace(' ', '-')}`}>{getStopStatusLabel(stop)}</span>
            </span>
            <span className="admin-history-route">
              <span><MapPin size={14} aria-hidden="true" />{stop.pickupAddress || stop.pickupLocation || 'Pickup not provided'}</span>
              <span><MapPin size={14} aria-hidden="true" />{stop.address || 'Destination not provided'}</span>
            </span>
            <span className="admin-history-card-footer"><span>{stop.customerName || 'Recipient not provided'}</span><span>{formatDate(getStopDate(stop))}</span></span>
          </button>
        ))}
        {riderStops.length === 0 && <div className="admin-history-empty">No rides are assigned to this rider yet.</div>}
      </div>
      {!isPreviewSession && rider.ownerAdminId === currentUser.id && (
        <DirectDriverChatPanel
          key={rider.id}
          driverId={rider.id}
          adminId={currentUser.id}
          currentUserId={currentUser.id}
          role="ADMIN"
          peerName={rider.name}
          request={request}
          isDarkMode={isDarkMode}
        />
      )}
    </section>
  );
}

function HistoryPanel({ stops, drivers, search, onSearchChange, onOpenRider, onOpenRide }) {
  const [category, setCategory] = useState('ONGOING');
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return stops.filter(stop => {
      if (category === 'DELIVERED' && !isDelivered(stop)) return false;
      if (category === 'ONGOING' && isDelivered(stop)) return false;
      if (!query) return true;
      const riderId = getHistoryRiderId(stop);
      const driver = drivers.find(item => item.id === riderId);
      return [
        stop.id,
        stop.trackingId,
        stop.name,
        stop.customerName,
        stop.address,
        stop.pickupAddress,
        driver?.name
      ].some(value => String(value || '').toLowerCase().includes(query));
    }).sort((a, b) => getRecentSortTime(b) - getRecentSortTime(a));
  }, [stops, drivers, search, category]);
  const ongoingCount = stops.filter(stop => !isDelivered(stop)).length;
  const deliveredCount = stops.filter(isDelivered).length;
  const groups = groupStopsByRider(filtered, drivers);

  return (
    <section className="admin-panel admin-history-panel">
      <div className="admin-panel-heading admin-history-heading">
        <div>
          <h2>Ride history</h2>
          <p>Select a rider to view their rides, call, or chat. Live tracking is available only for active assignments with shared location.</p>
        </div>
        <label className="admin-table-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            placeholder="Search rides"
            aria-label="Search rides"
          />
        </label>
      </div>
      <div className="admin-history-tabs" role="group" aria-label="Ride history category">
        <button type="button" aria-pressed={category === 'ONGOING'} onClick={() => setCategory('ONGOING')}>
          Pending / Ongoing <span>{ongoingCount}</span>
        </button>
        <button type="button" aria-pressed={category === 'DELIVERED'} onClick={() => setCategory('DELIVERED')}>
          Delivered <span>{deliveredCount}</span>
        </button>
      </div>
      <div className="admin-history-list">
        {groups.map(group => (
          <article className="admin-rider-group" key={group.id}>
            {group.rider ? (
              <button type="button" className="admin-history-rider-button" onClick={() => onOpenRider(group.rider)}>
                <span className="admin-driver-avatar">{String(group.rider.name || '?').slice(0, 1).toUpperCase()}</span>
                <span><strong>{group.rider.name}</strong><small>{group.rider.vehicle || group.rider.zone || 'Rider profile'}</small></span>
                <span className="admin-panel-count">{group.stops.length} {group.stops.length === 1 ? 'ride' : 'rides'}</span>
              </button>
            ) : (
              <div className="admin-history-unassigned-heading">
                <strong>{group.riderId ? 'Rider profile unavailable' : 'Unassigned rides'}</strong>
                <span>{group.stops.length}</span>
              </div>
            )}
            {(group.rider ? group.stops.slice(0, 1) : group.stops).map(stop => (
              <button className="admin-recent-ride" type="button" key={stop.id} onClick={() => onOpenRide(stop)}>
                <span><strong>{stop.name || stop.customerName || 'Delivery'}</strong><small>{stop.address || 'Destination not provided'}</small></span>
                <span className={`admin-status-badge status-${getStopStatusLabel(stop).toLowerCase().replace(' ', '-')}`}>{getStopStatusLabel(stop)}</span>
              </button>
            ))}
            {group.rider && group.stops.length > 1 && (
              <p className="admin-history-more-rides">
                +{group.stops.length - 1} more in this rider's profile
              </p>
            )}
          </article>
        ))}
        {groups.length === 0 && (
          <div className="admin-history-empty">
            {stops.length === 0
              ? 'Rides will appear here when they are created.'
              : 'No rides match your search in this category.'}
          </div>
        )}
      </div>
    </section>
  );
}

function formatRideStatus(stop, rider) {
  const status = String(stop.dispatchStatus || stop.status || '').toUpperCase();
  if (isDelivered(stop) || ['DELIVERED', 'COMPLETED'].includes(status)) return 'Delivered';
  if (isFailed(stop) || ['FAILED', 'UNDELIVERED', 'DELIVERY_FAILED'].includes(status)) return 'Failed';
  if (status === 'IN_PROGRESS' || rider?.routeStatus === 'IN_PROGRESS') return 'On the way';
  return 'Pending';
}

function DriversPanel({ drivers, stops, now, onViewDriver }) {
  if (!drivers.length) {
    return <section className="admin-panel admin-empty-panel"><Truck size={24} /><h2>No drivers yet</h2><p>Drivers added to your fleet will appear here.</p></section>;
  }
  return (
    <section className="admin-panel admin-driver-panel">
      <div className="admin-panel-heading">
        <div><h2>Drivers</h2><p>Driver availability and assigned delivery workload</p></div>
        <span className="admin-panel-count">{drivers.length} total</span>
      </div>
      <div className="admin-driver-list">
        {drivers.map(driver => {
          const fresh = Boolean(
            driver.isTracking &&
            driver.locationUpdatedAt &&
            now - new Date(driver.locationUpdatedAt).getTime() < 90_000
          );
          const assignedCount = stops.filter(stop => stop.assignedDriverId === driver.id && !isDelivered(stop)).length;
          const initials = String(driver.name || '?').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
          return (
            <article className="admin-driver-card" key={driver.id}>
              <div className="admin-driver-avatar">{initials}</div>
              <div className="admin-driver-info">
                <strong>{driver.name}</strong>
                <span>{driver.vehicle || driver.zone || driver.email || 'Fleet driver'}</span>
              </div>
              <span className={`admin-driver-status ${fresh ? 'is-online' : ''}`}>
                <i />{fresh ? 'On duty' : driver.routeStatus === 'IN_PROGRESS' ? 'On route' : 'Offline'}
              </span>
              <div className="admin-driver-deliveries">
                <strong>{assignedCount > 0 ? 'Rider found' : 'Not found'}</strong>
                <span>{assignedCount} active {assignedCount === 1 ? 'delivery' : 'deliveries'}</span>
              </div>
              <button type="button" className="admin-view-button" onClick={() => onViewDriver(driver)}>View profile</button>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function PlaceholderPage({ page, stops, onNavigate }) {
  const item = ADMIN_NAV_ITEMS.find(nav => nav.id === page);
  const Icon = item?.icon || Building2;
  const isNotifications = page === 'NOTIFICATIONS';
  const pending = stops.filter(stop => !isDelivered(stop) && !isFailed(stop));
  return (
    <section className="admin-panel admin-placeholder-panel">
      <span className="admin-placeholder-icon"><Icon size={22} /></span>
      <h2>{item?.label || 'Dashboard'}</h2>
      {isNotifications ? (
        <>
          <p>{pending.length ? `${pending.length} delivery${pending.length === 1 ? '' : 'ies'} currently awaiting completion.` : 'There are no pending deliveries requiring attention.'}</p>
          {pending.length > 0 && <button type="button" className="admin-primary-button" onClick={() => onNavigate('DELIVERIES')}>Review pending deliveries</button>}
        </>
      ) : (
        <>
          <p>This section is ready for a future phase. Your existing route planning, deliveries, driver tracking, and analytics remain available.</p>
          <button type="button" className="admin-primary-button" onClick={() => onNavigate('OVERVIEW')}>Back to overview</button>
        </>
      )}
    </section>
  );
}

function PaymentsPanel({ currentUser }) {
  const accountName = currentUser.orgName || currentUser.businessName || currentUser.name || 'Business account';
  return (
    <section className="admin-payments-page" aria-label="Business payments">
      <div className="admin-payments-grid">
        <article className="admin-payment-atm-card" aria-label="DropLag business payment card preview">
          <div className="admin-payment-card-heading">
            <span className="admin-payment-brand-mark" aria-hidden="true">D</span>
            <span className="admin-payment-brand-copy"><strong>DropLag</strong><small>BUSINESS</small></span>
            <span className="admin-payment-card-status">PAYMENTS</span>
          </div>
          <span className="admin-payment-card-chip" aria-hidden="true"><i /></span>
          <div className="admin-payment-card-balance">
            <span>Available balance</span>
            <strong>Not connected</strong>
          </div>
          <div className="admin-payment-card-footer">
            <span><small>ACCOUNT HOLDER</small><strong>{accountName}</strong></span>
            <span className="admin-payment-card-network">DL</span>
          </div>
        </article>

        <article className="admin-panel admin-payment-summary">
          <div className="admin-panel-heading">
            <div><h2>Business payments</h2><p>Payment account overview</p></div>
            <CreditCard size={20} aria-hidden="true" />
          </div>
          <div className="admin-payment-summary-status">
            <span className="admin-payment-status-dot" />
            <span><strong>Wallet not connected</strong><small>No balance or payment history is available yet.</small></span>
          </div>
          <p className="admin-payment-summary-note">
            This card is a visual preview only. Deposits, transfers, and live balances are not enabled.
          </p>
        </article>
      </div>
      <p className="admin-payment-preview-note" role="note">
        Connect a payment provider to activate business wallet features.
      </p>
    </section>
  );
}

function ProfileSettingsPage({
  currentUser,
  onNavigate,
  isDarkMode,
  onToggleDarkMode,
  notificationSoundSettings
}) {
  const initials = String(currentUser.name || 'Admin')
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase();
  const navigation = [
    { page: 'ANALYTICS', label: 'Fleet analytics', icon: BarChart3 },
    { page: 'OVERVIEW', label: 'View overview', icon: Eye },
    { page: 'SETTINGS', label: 'Profile settings', icon: Settings }
  ];

  return (
    <section className="admin-profile-settings" aria-labelledby="admin-profile-settings-title">
      <header className="admin-profile-settings-header">
        <button
          type="button"
          className="admin-history-back-icon"
          onClick={() => onNavigate('OVERVIEW')}
          aria-label="Back to overview"
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="admin-profile-settings-title">
          <span>ACCOUNT</span>
          <h2 id="admin-profile-settings-title">Profile settings</h2>
        </div>
        <nav className="admin-profile-settings-navigation" aria-label="Profile navigation">
          {navigation.map(({ page: targetPage, label, icon: Icon }) => (
            <button
              key={targetPage}
              type="button"
              onClick={() => onNavigate(targetPage)}
              aria-label={label}
              aria-current={targetPage === 'SETTINGS' ? 'page' : undefined}
              title={label}
            >
              <Icon size={19} aria-hidden="true" />
            </button>
          ))}
        </nav>
      </header>

      <article className="admin-profile-settings-card">
        <div className="admin-profile-settings-avatar" aria-hidden="true">{initials}</div>
        <div className="admin-profile-settings-identity">
          <h3>{currentUser.name || 'Administrator'}</h3>
          <p>{currentUser.email || 'Email not provided'}</p>
        </div>
        <span className="admin-profile-settings-role">Administrator</span>
      </article>

      <section className="admin-profile-settings-details" aria-label="Account details">
        {currentUser.orgName && (
          <div>
            <span>Fleet / organization</span>
            <strong>{currentUser.orgName}</strong>
          </div>
        )}
        <div>
          <span>Account</span>
          <strong>{currentUser.email || currentUser.name || 'Administrator'}</strong>
        </div>
        <div>
          <span>Access</span>
          <strong>Administrator</strong>
        </div>
      </section>

      <NotificationSoundSettings
        idPrefix="admin"
        request={notificationSoundSettings.request}
        userId={currentUser.id}
        soundId={notificationSoundSettings.soundId}
        onSoundChange={notificationSoundSettings.onSoundChange}
        onEnableSound={notificationSoundSettings.onEnableSound}
        onPreviewSound={notificationSoundSettings.onPreviewSound}
        audioReady={notificationSoundSettings.audioReady}
        audioError={notificationSoundSettings.audioError}
        preferenceError={notificationSoundSettings.preferenceError}
      />

      <section className="admin-appearance-setting" aria-labelledby="admin-appearance-title">
        <span className="admin-appearance-icon" aria-hidden="true">
          {isDarkMode ? <Moon size={18} /> : <Sun size={18} />}
        </span>
        <div className="admin-appearance-copy">
          <h3 id="admin-appearance-title">Dark mode</h3>
          <p>Use a darker appearance across the admin dashboard.</p>
        </div>
        <button
          type="button"
          className="admin-appearance-switch"
          role="switch"
          aria-label="Dark mode"
          aria-checked={isDarkMode}
          onClick={onToggleDarkMode}
        >
          <span />
        </button>
      </section>
    </section>
  );
}

function OverviewSummary({ stops, activeDrivers, riderAvailability, onNavigate, onStartDelivery }) {
  const completed = stops.filter(isDelivered).length;
  const failed = stops.filter(isFailed).length;
  const metrics = [
    { label: 'Total deliveries', value: stops.length, icon: Package, tone: 'violet', page: 'DELIVERIES' },
    { label: 'To complete', value: stops.length - completed - failed, icon: Route, tone: 'orange', page: 'DELIVERIES' },
    { label: 'Delivered', value: completed, icon: CheckCircle2, tone: 'slate', page: 'DELIVERIES' },
    { label: 'Can accept rides', value: riderAvailability.available, icon: Users, tone: 'violet', page: 'DRIVERS' }
  ];

  return (
    <section className="admin-overview-summary" aria-labelledby="admin-overview-title">
      <div className="admin-overview-heading">
        <div>
          <span>FLEET OVERVIEW</span>
          <h2 id="admin-overview-title">Your operations at a glance</h2>
          <p>Delivery progress and rider activity across your fleet.</p>
        </div>
        <button type="button" className="admin-overview-primary-action" onClick={onStartDelivery}>
          <Plus size={17} aria-hidden="true" />
          <span>Plan a delivery</span>
        </button>
      </div>
      <div className="admin-overview-metrics">
        {metrics.map(({ label, value, icon: Icon, tone, page }) => (
          <button
            type="button"
            className="admin-overview-metric"
            key={label}
            onClick={() => onNavigate(page)}
          >
            <span className={`admin-overview-metric-icon tone-${tone}`}><Icon size={18} aria-hidden="true" /></span>
            <span className="admin-overview-metric-copy">
              <strong>{value}</strong>
              <small>{label}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="admin-overview-shortcuts" aria-label="Quick actions">
        <button type="button" onClick={() => onNavigate('LIVE_TRACKING')}>
          <Radio size={16} aria-hidden="true" />
          <span>Open live tracking</span>
          <ExternalLink size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => onNavigate('DELIVERIES')}>
          <Package size={16} aria-hidden="true" />
          <span>Browse delivery history</span>
          <ExternalLink size={14} aria-hidden="true" />
        </button>
      </div>
      <p className="admin-overview-footnote">
        {riderAvailability.idle} idle and {riderAvailability.onActiveRide} on an active ride with
        {' '}remaining route capacity. {activeDrivers} {activeDrivers === 1 ? 'rider is' : 'riders are'}
        {' '}sharing a recent location; distance and package limits are checked per offer. Cross-business consent applies to combined routes.
      </p>
    </section>
  );
}

function MobileAdminNav({ page, onNavigate, onOpenMenu }) {
  const items = [
    { id: 'OVERVIEW', label: 'Overview', icon: LayoutDashboard },
    { id: 'DELIVERIES', label: 'History', icon: Package },
    { id: 'ROUTES', label: 'Routes', icon: Route },
    { id: 'LIVE_TRACKING', label: 'Tracking', icon: Radio }
  ];
  const isMoreActive = !items.some(item => item.id === page);

  return (
    <nav className="admin-mobile-nav" aria-label="Primary navigation">
      {items.map(({ id, label, icon: Icon }) => (
        <button
          type="button"
          key={id}
          aria-current={page === id ? 'page' : undefined}
          onClick={() => onNavigate(id)}
        >
          <Icon size={19} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
      <button
        type="button"
        aria-label="More sections"
        aria-current={isMoreActive ? 'page' : undefined}
        onClick={onOpenMenu}
      >
        <Menu size={19} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}

export default function AdminDashboard({
  page = 'OVERVIEW',
  currentUser,
  isDarkMode,
  onToggleDarkMode,
  request,
  isPreviewSession,
  stops,
  drivers,
  selectedStopId,
  now,
  mapContent,
  profileMenu,
  search,
  onSearchChange,
  onNavigate,
  onStartDelivery,
  onOpenMenu,
  onOpenSupport,
  onTrackDriver,
  activeRider,
  onRememberRide,
  onStopUpdate,
  notificationDeliveryId,
  onNotificationNavigationComplete,
  notificationSoundSettings,
}) {
  const [selectedDeliveryOverride, setSelectedDelivery] = useState(null);
  const notificationSelectedDelivery = page === 'DELIVERIES' && notificationDeliveryId
    ? stops.find(item => String(item.id) === String(notificationDeliveryId)) || null
    : null;
  const selectedDelivery = notificationSelectedDelivery || selectedDeliveryOverride;
  const [historicalRiderId, setHistoricalRiderId] = useState('');
  const [linkingHistoricalRider, setLinkingHistoricalRider] = useState(false);
  const [historicalRiderLinkError, setHistoricalRiderLinkError] = useState('');
  const [selectedDriver, setSelectedDriver] = useState(null);
  const [selectedRiderId, setSelectedRiderId] = useState('');
  const [trackingReturn, setTrackingReturn] = useState({ page: 'DELIVERIES', riderId: '' });
  const [recentlyViewedIds, setRecentlyViewedIds] = useState([]);
  const restoreRiderOnReturnRef = useRef(null);
  const selectedDeliveryRiderId = selectedDelivery ? getHistoryRiderId(selectedDelivery) : '';
  const selectedDeliveryDriver = selectedDeliveryRiderId
    ? drivers.find(driver => driver.id === selectedDeliveryRiderId)
    : null;
  const selectedDeliveryHasRiderId = Boolean(selectedDeliveryRiderId);
  const selectedDeliveryHasActiveRider = Boolean(
    selectedDelivery?.assignedDriverId && !isDelivered(selectedDelivery)
  );
  const historicalRiders = drivers.filter(driver => driver.ownerAdminId === currentUser.id);
  const canLinkHistoricalRider = Boolean(
    selectedDelivery
    && isDelivered(selectedDelivery)
    && !selectedDeliveryDriver
    && !isPreviewSession
  );
  const selectedRider = drivers.find(driver => driver.id === selectedRiderId) || null;
  const total = stops.length;
  const completed = stops.filter(isDelivered).length;
  const failed = stops.filter(isFailed).length;
  const pending = total - completed - failed;
  const riderAvailability = getRiderAvailabilitySummary(drivers, stops, now);
  const activeDrivers = riderAvailability.online;
  const notifications = pending;
  const title = ADMIN_NAV_ITEMS.find(item => item.id === page)?.label || 'Dashboard';
  const rememberRide = stop => {
    setRecentlyViewedIds(previous => [stop.id, ...previous.filter(id => id !== stop.id)].slice(0, 3));
    onRememberRide(stop.id);
  };
  const openDelivery = stop => {
    rememberRide(stop);
    setHistoricalRiderId('');
    setHistoricalRiderLinkError('');
    setSelectedDelivery(stop);
  };
  const openRiderProfile = rider => {
    const latestRide = getRiderTrackingStop(stops, rider.id);
    if (latestRide) rememberRide(latestRide);
    setTrackingReturn({
      page: page === 'OVERVIEW' ? 'OVERVIEW' : 'DELIVERIES',
      riderId: rider.id
    });
    setSelectedRiderId('');
    onTrackDriver(rider.id, latestRide?.id);
  };
  const linkHistoricalRider = async () => {
    if (!selectedDelivery || !historicalRiderId || linkingHistoricalRider) return;
    setLinkingHistoricalRider(true);
    setHistoricalRiderLinkError('');
    try {
      const { stop } = await request(`/api/stops/${encodeURIComponent(selectedDelivery.id)}/history-rider`, {
        method: 'POST',
        body: JSON.stringify({ riderId: historicalRiderId })
      });
      if (!stop || stop.id !== selectedDelivery.id) {
        throw new Error('The historical rider link could not be confirmed.');
      }
      onStopUpdate(stop);
      setSelectedDelivery(stop);
      setHistoricalRiderId('');
    } catch (error) {
      setHistoricalRiderLinkError(error.message);
    } finally {
      setLinkingHistoricalRider(false);
    }
  };
  const openRideTracking = stop => {
    rememberRide(stop);
    setTrackingReturn({
      page: page === 'OVERVIEW' ? 'OVERVIEW' : 'DELIVERIES',
      riderId: selectedRiderId
    });
    setSelectedRiderId('');
    onTrackDriver(getHistoryRiderId(stop), stop.id);
  };
  const navigate = view => {
    setSelectedRiderId('');
    onNavigate(view);
  };
  const closeSelectedDelivery = () => {
    setSelectedDelivery(null);
    if (notificationDeliveryId) onNotificationNavigationComplete?.('');
  };
  const returnFromTracking = () => {
    restoreRiderOnReturnRef.current = trackingReturn.riderId
      ? { page: trackingReturn.page, riderId: trackingReturn.riderId }
      : null;
    navigate(trackingReturn.page);
  };
  useEffect(() => {
    const restore = restoreRiderOnReturnRef.current;
    restoreRiderOnReturnRef.current = null;
    setSelectedRiderId(restore?.page === page ? restore.riderId : '');
    setSelectedDelivery(null);
  }, [page]);
  useEffect(() => {
    if (page !== 'DELIVERIES' && notificationDeliveryId) {
      onNotificationNavigationComplete?.('');
    }
  }, [page, notificationDeliveryId, onNotificationNavigationComplete]);
  const overview = page === 'OVERVIEW';
  const isFullMap = page === 'LIVE_TRACKING';
  const showHistory = page === 'DELIVERIES';
  const showDrivers = page === 'DRIVERS';
  const showAnalytics = page === 'ANALYTICS';
  const selectedTrackingDelivery = stops.find(stop => stop.id === selectedStopId) || null;
  const selectedTrackingDriverId = selectedTrackingDelivery
    ? getHistoryRiderId(selectedTrackingDelivery)
    : activeRider?.id;
  const selectedTrackingDriver = drivers.find(driver => driver.id === selectedTrackingDriverId)
    || (activeRider?.id === selectedTrackingDriverId ? activeRider : null);
  const selectedTrackingStatus = selectedTrackingDelivery
    ? formatRideStatus(selectedTrackingDelivery, selectedTrackingDriver)
    : '';
  const selectedTrackingRides = selectedTrackingDriver
    ? stops
      .filter(stop => getHistoryRiderId(stop) === selectedTrackingDriver.id)
      .sort((left, right) => getRecentSortTime(right) - getRecentSortTime(left))
    : [];
  const selectedTrackingDriverLocationTime = new Date(
    selectedTrackingDriver?.locationUpdatedAt || ''
  ).getTime();
  const selectedTrackingDriverIsLive = Boolean(
    selectedTrackingDriver?.isTracking
    && Number.isFinite(selectedTrackingDriverLocationTime)
    && now - selectedTrackingDriverLocationTime < 90_000
  );
  const selectedTrackingHasActiveAssignment = Boolean(
    selectedTrackingDelivery?.assignedDriverId
    && !isDelivered(selectedTrackingDelivery)
    && !isFailed(selectedTrackingDelivery)
    && String(selectedTrackingDelivery.dispatchStatus || selectedTrackingDelivery.status || '')
      .toUpperCase() !== 'CANCELLED'
  );

  return (
    <main className="tobs-admin-dashboard">
      <header className="admin-topbar">
        <div className="admin-topbar-heading">
          <button type="button" className="admin-mobile-menu-button" onClick={onOpenMenu} aria-label="Open navigation">
            <Menu size={19} />
          </button>
          <div className="admin-breadcrumb"><span>Workspace</span><span>/</span><strong>{title}</strong></div>
          <h1>{overview ? `Welcome back, ${currentUser.name?.split(' ')[0] || 'Admin'}` : title}</h1>
          <p>{overview ? 'Here is what is happening across your fleet today.' : 'Manage and monitor your DropLag operations.'}</p>
        </div>
        <div className="admin-topbar-actions">
          <button
            type="button"
            className="admin-icon-button admin-notification-button"
            title={`${notifications} pending deliveries`}
            aria-label={`${notifications} pending deliveries`}
            onClick={() => navigate('NOTIFICATIONS')}
          >
            <Bell size={18} />
            {notifications > 0 && <span>{notifications > 99 ? '99+' : notifications}</span>}
          </button>
          <button
            type="button"
            className="admin-icon-button"
            title="Customer Care chat"
            aria-label="Customer Care chat"
            onClick={onOpenSupport}
          >
            <MessageSquare size={18} />
          </button>
          <div className="admin-profile">
            <div className="admin-profile-copy"><strong>{currentUser.name}</strong><span>Administrator</span></div>
            {profileMenu || <ChevronDown size={16} />}
          </div>
        </div>
      </header>

      {isFullMap ? (
        <div className="admin-page-content admin-full-map-page">
          <div className="admin-map-page-heading">
            <div className="admin-map-page-title">
              <button
                type="button"
                className="admin-history-back-icon"
                onClick={returnFromTracking}
                aria-label={`Back to ${trackingReturn.page === 'OVERVIEW' ? 'overview' : 'history'}`}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <div><h2>Live Tracking</h2><p>Only current, driver-shared GPS locations are shown on the map.</p></div>
            </div>
            <span className="admin-live-indicator"><i />{activeDrivers} drivers sharing location</span>
          </div>
          {selectedTrackingDriver && (
            <div className="admin-tracking-rider-summary">
              <span className="admin-history-profile-avatar" aria-hidden="true">
                {String(selectedTrackingDriver.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="admin-tracking-rider-copy">
                <strong>{selectedTrackingDriver.name}</strong>
                <small>{getRiderVehicleSummary(selectedTrackingDriver)}</small>
              </span>
              {selectedTrackingDriver.phone && (
                <a className="admin-history-call-button" href={`tel:${selectedTrackingDriver.phone}`} aria-label={`Call ${selectedTrackingDriver.name}`}>
                  <Phone size={17} aria-hidden="true" />
                </a>
              )}
            </div>
          )}
          <div className="admin-map-frame admin-map-frame-full">{mapContent}</div>
          <div className="admin-map-caption"><span><i className="map-key-delivery" /> Delivery destinations</span><span><i className="map-key-driver" /> Fresh driver locations</span></div>
          {selectedTrackingDelivery && (
            <section className="admin-panel admin-tracking-details" aria-labelledby="tracking-ride-title">
              <div className="admin-panel-heading">
                <div>
                  <h2 id="tracking-ride-title">{selectedTrackingDelivery.name || selectedTrackingDelivery.customerName || 'Selected ride'}</h2>
                  <p>{selectedTrackingDelivery.trackingId || selectedTrackingDelivery.id} · {formatRideStatus(selectedTrackingDelivery, selectedTrackingDriver)}</p>
                </div>
                <span className={`admin-status-badge status-${selectedTrackingStatus.toLowerCase().replaceAll(' ', '-')}`}>
                  {selectedTrackingStatus}
                </span>
              </div>
              <dl className="admin-tracking-details-list">
                <div><dt>Destination</dt><dd>{selectedTrackingDelivery.address || selectedTrackingDelivery.name || 'Address not provided'}</dd></div>
                <div><dt>Pickup</dt><dd>{selectedTrackingDelivery.pickupAddress || selectedTrackingDelivery.pickupLocation || 'Pickup not provided'}</dd></div>
                <div><dt>Rider</dt><dd>{selectedTrackingDriver?.name || 'Unassigned'}</dd></div>
                <div><dt>Rider location</dt><dd>
                  {selectedTrackingDriverIsLive
                    && Number.isFinite(selectedTrackingDriver.lat)
                    && Number.isFinite(selectedTrackingDriver.lng)
                    ? `${selectedTrackingDriver.lat.toFixed(5)}, ${selectedTrackingDriver.lng.toFixed(5)}${selectedTrackingDriver.locationUpdatedAt ? ` · Updated ${formatRelativeTime(selectedTrackingDriver.locationUpdatedAt, now)}` : ''}`
                    : 'No shared location available'}
                </dd></div>
              </dl>
              {!selectedTrackingDriver && (
                <p className="admin-delivery-unassigned-note">
                    This ride has no linked rider yet, so rider location, calls, and chat are unavailable.
                </p>
              )}
              {selectedTrackingRides.length > 0 && (
                <div className="admin-tracking-routes">
                  <h3>Rider routes <span>{selectedTrackingRides.length}</span></h3>
                  <div className="admin-history-list">
                    {selectedTrackingRides.map(stop => (
                      <button
                        type="button"
                        key={stop.id}
                        className="admin-recent-ride"
                        aria-current={stop.id === selectedTrackingDelivery.id ? 'true' : undefined}
                        onClick={() => {
                          rememberRide(stop);
                          onTrackDriver(selectedTrackingDriver.id, stop.id);
                        }}
                      >
                        <span>
                          <strong>{stop.name || stop.customerName || 'Delivery'}</strong>
                          <small>{stop.address || 'Destination not provided'}</small>
                        </span>
                        <span className={`admin-status-badge status-${getStopStatusLabel(stop).toLowerCase().replace(' ', '-')}`}>
                          {getStopStatusLabel(stop)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {isDelivered(selectedTrackingDelivery)
                && !getHistoryRiderId(selectedTrackingDelivery)
                && !isPreviewSession && (
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => openDelivery(selectedTrackingDelivery)}
                  >
                    Link this completed ride to its rider
                  </button>
                )}
              {selectedTrackingHasActiveAssignment && (
                <DeliveryChatPanel
                  key={selectedTrackingDelivery.id}
                  deliveryId={selectedTrackingDelivery.id}
                  currentUserId={currentUser.id}
                  request={request}
                  autoOpen
                  conversationTitle={`Chat with ${selectedTrackingDriver?.name || 'rider'}`}
                  isDarkMode={isDarkMode}
                />
              )}
              {!isPreviewSession
                && !selectedTrackingHasActiveAssignment
                && selectedTrackingDriver?.ownerAdminId === currentUser.id && (
                  <DirectDriverChatPanel
                    key={selectedTrackingDriver.id}
                    driverId={selectedTrackingDriver.id}
                    adminId={currentUser.id}
                    currentUserId={currentUser.id}
                    role="ADMIN"
                    peerName={selectedTrackingDriver.name}
                    request={request}
                    isDarkMode={isDarkMode}
                  />
                )}
            </section>
          )}
          {!selectedTrackingDelivery && selectedTrackingDriver && (
            <section className="admin-panel admin-tracking-details" aria-label="Rider contact">
              <div className="admin-panel-heading">
                <div><h2>{selectedTrackingDriver.name}</h2><p>{getRiderVehicleSummary(selectedTrackingDriver)}</p></div>
                <span className={`admin-driver-status ${selectedTrackingDriverIsLive ? 'is-online' : ''}`}>
                  <i />{selectedTrackingDriverIsLive ? 'Sharing location' : 'Location unavailable'}
                </span>
              </div>
              {selectedTrackingRides.length > 0 && (
                <div className="admin-tracking-routes">
                  <h3>Rider routes <span>{selectedTrackingRides.length}</span></h3>
                  <div className="admin-history-list">
                    {selectedTrackingRides.map(stop => (
                      <button
                        type="button"
                        key={stop.id}
                        className="admin-recent-ride"
                        onClick={() => {
                          rememberRide(stop);
                          onTrackDriver(selectedTrackingDriver.id, stop.id);
                        }}
                      >
                        <span>
                          <strong>{stop.name || stop.customerName || 'Delivery'}</strong>
                          <small>{stop.address || 'Destination not provided'}</small>
                        </span>
                        <span className={`admin-status-badge status-${getStopStatusLabel(stop).toLowerCase().replace(' ', '-')}`}>
                          {getStopStatusLabel(stop)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!isPreviewSession && selectedTrackingDriver.ownerAdminId === currentUser.id && (
                <DirectDriverChatPanel
                  key={selectedTrackingDriver.id}
                  driverId={selectedTrackingDriver.id}
                  adminId={currentUser.id}
                  currentUserId={currentUser.id}
                  role="ADMIN"
                  peerName={selectedTrackingDriver.name}
                  request={request}
                  isDarkMode={isDarkMode}
                />
              )}
            </section>
          )}
        </div>
      ) : page === 'SETTINGS' ? (
        <div className="admin-page-content">
          <ProfileSettingsPage
            currentUser={currentUser}
            onNavigate={navigate}
            isDarkMode={isDarkMode}
            onToggleDarkMode={onToggleDarkMode}
            notificationSoundSettings={notificationSoundSettings}
          />
        </div>
      ) : page === 'ROUTES' ? (
        <section className="admin-panel admin-placeholder-panel">
          <span className="admin-placeholder-icon"><Route size={22} /></span>
          <h2>Route Planner</h2>
          <p>Use the route planning workspace to create, assign, and optimize delivery routes.</p>
          <button type="button" className="admin-primary-button" onClick={() => navigate('OVERVIEW')}>Back to overview</button>
        </section>
      ) : (showHistory || showAnalytics || showDrivers || overview) ? (
        <div className="admin-page-content">
          {overview && !selectedRider && (
            <>
              <OverviewSummary
                stops={stops}
                activeDrivers={activeDrivers}
                riderAvailability={riderAvailability}
                onNavigate={navigate}
                onStartDelivery={onStartDelivery}
              />
              <RecentRidesPanel
                stops={stops}
                drivers={drivers}
                recentlyViewedIds={recentlyViewedIds}
                onNavigate={navigate}
                onOpenRider={openRiderProfile}
                onOpenRide={openRideTracking}
              />
            </>
          )}
          {showAnalytics && <DeliveryChart stops={stops} now={now} />}
          {selectedRider && (overview || showHistory) && (
            <RiderHistoryProfile
              rider={selectedRider}
              stops={stops}
              currentUser={currentUser}
              request={request}
              isPreviewSession={isPreviewSession}
              isDarkMode={isDarkMode}
              now={now}
              backLabel={showHistory ? 'history' : 'recent rides'}
              onBack={() => setSelectedRiderId('')}
              onOpenRide={openRideTracking}
            />
          )}
          {showHistory && !selectedRider && (
            <HistoryPanel
              stops={stops}
              drivers={drivers}
              search={search}
              onSearchChange={onSearchChange}
              onOpenRider={openRiderProfile}
              onOpenRide={openRideTracking}
            />
          )}
          {showDrivers && <DriversPanel drivers={drivers} stops={stops} now={now} onViewDriver={setSelectedDriver} />}
        </div>
      ) : (
        <div className="admin-page-content">
          {page === 'PAYMENTS'
            ? <PaymentsPanel currentUser={currentUser} />
            : <PlaceholderPage page={page} stops={stops} onNavigate={navigate} />}
        </div>
      )}

      {page !== 'ROUTES' && (
        <MobileAdminNav page={page} onNavigate={navigate} onOpenMenu={onOpenMenu} />
      )}

      {selectedDelivery && (
        <div className="admin-dialog-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) closeSelectedDelivery();
        }}>
          <section className="admin-delivery-dialog" role="dialog" aria-modal="true" aria-labelledby="delivery-details-title">
            <div className="admin-dialog-heading">
              <div><span>Delivery details</span><h2 id="delivery-details-title">{selectedDelivery.trackingId || selectedDelivery.id}</h2></div>
              <button type="button" className="admin-icon-button" onClick={closeSelectedDelivery} aria-label="Close details"><X size={18} /></button>
            </div>
            <dl>
              <div><dt>Customer</dt><dd>{selectedDelivery.customerName || '—'}</dd></div>
              <div><dt>Pickup location</dt><dd>{selectedDelivery.pickupAddress || selectedDelivery.pickupLocation || '—'}</dd></div>
              <div><dt>Destination</dt><dd>{selectedDelivery.address || '—'}</dd></div>
              <div>
                <dt>{selectedDeliveryHasActiveRider ? 'Assigned rider' : selectedDeliveryHasRiderId ? 'Last assigned rider' : 'Assigned rider'}</dt>
                <dd>{selectedDeliveryDriver?.name || (selectedDeliveryHasRiderId ? 'Rider profile unavailable' : 'Unassigned')}</dd>
              </div>
              {selectedDeliveryDriver?.phone && (
                <div>
                  <dt>Rider phone</dt>
                  <dd><a href={`tel:${selectedDeliveryDriver.phone}`}>{selectedDeliveryDriver.phone} · Call rider</a></dd>
                </div>
              )}
              <div><dt>Delivery date</dt><dd>{formatDate(getStopDate(selectedDelivery))}</dd></div>
              <div><dt>Status</dt><dd><span className={`admin-status-badge status-${getStopStatusLabel(selectedDelivery).toLowerCase().replace(' ', '-')}`}>{getStopStatusLabel(selectedDelivery)}</span></dd></div>
              <div><dt>Current rider location</dt><dd>
                {selectedDeliveryDriver
                  && Number.isFinite(selectedDeliveryDriver.lat)
                  && Number.isFinite(selectedDeliveryDriver.lng)
                  ? `${selectedDeliveryDriver.lat.toFixed(5)}, ${selectedDeliveryDriver.lng.toFixed(5)}${selectedDeliveryDriver.locationUpdatedAt ? ` · Updated ${formatRelativeTime(selectedDeliveryDriver.locationUpdatedAt, now)}` : ''}`
                  : 'No shared location available'}
              </dd></div>
            </dl>
            {!selectedDeliveryHasActiveRider && !selectedDeliveryHasRiderId && (
              <p className="admin-delivery-unassigned-note">
                No rider is linked to this delivery record, so live tracking and rider chat are unavailable.
              </p>
            )}
            {!selectedDeliveryHasActiveRider && selectedDeliveryHasRiderId && !selectedDeliveryDriver && (
              <p className="admin-delivery-unassigned-note">
                This delivery has a saved rider ID, but that rider profile is unavailable in this business account.
              </p>
            )}
            {!selectedDeliveryHasActiveRider && selectedDeliveryDriver && (
              <p className="admin-delivery-unassigned-note">
                This delivered ride is linked to its last rider. Its route is no longer actively assigned, so live tracking for this delivery is unavailable.
              </p>
            )}
            {canLinkHistoricalRider && (
              <div className="admin-delivery-actions space-y-2">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="historical-rider-select">
                  Link this completed ride to its rider
                </label>
                <select
                  id="historical-rider-select"
                  aria-label="Select historical rider"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                  value={historicalRiderId}
                  onChange={event => {
                    setHistoricalRiderId(event.target.value);
                    setHistoricalRiderLinkError('');
                  }}
                  disabled={linkingHistoricalRider}
                >
                  <option value="">Select a rider</option>
                  {historicalRiders.map(rider => (
                    <option key={rider.id} value={rider.id}>{rider.name}</option>
                  ))}
                </select>
                {historicalRiders.length === 0 && (
                  <p className="text-[11px] text-slate-600">No riders are available in this business.</p>
                )}
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={linkHistoricalRider}
                  disabled={linkingHistoricalRider || !historicalRiderId}
                >
                  {linkingHistoricalRider ? 'Saving rider link...' : 'Link rider'}
                </button>
                {historicalRiderLinkError && <p className="text-[11px] text-rose-700" role="alert">{historicalRiderLinkError}</p>}
                <p className="text-[10px] leading-relaxed text-slate-500">
                  This restores the rider profile and contact history; completed rides do not have live tracking.
                </p>
              </div>
            )}
            {selectedDelivery.customerName && <p className="admin-delivery-recipient">Received by {selectedDelivery.customerName}</p>}
            {selectedDeliveryHasActiveRider && (
              <div className="admin-delivery-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={() => {
                    const driverId = selectedDelivery.assignedDriverId;
                    closeSelectedDelivery();
                    onTrackDriver(driverId, selectedDelivery.id);
                  }}
                >
                  <MapPin size={15} /> Track rider live
                </button>
              </div>
            )}
            {!selectedDeliveryHasActiveRider && selectedDeliveryDriver && (
              <div className="admin-delivery-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={() => {
                    closeSelectedDelivery();
                    openRiderProfile(selectedDeliveryDriver);
                  }}
                >
                  View rider profile
                </button>
              </div>
            )}
            {!isPreviewSession && selectedDeliveryDriver?.ownerAdminId === currentUser.id && (
              <DirectDriverChatPanel
                key={selectedDeliveryDriver.id}
                driverId={selectedDeliveryDriver.id}
                adminId={currentUser.id}
                currentUserId={currentUser.id}
                role="ADMIN"
                peerName={selectedDeliveryDriver.name}
                request={request}
                isDarkMode={isDarkMode}
              />
            )}
          </section>
        </div>
      )}

      {selectedDriver && (
        <div className="admin-dialog-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) setSelectedDriver(null);
        }}>
          <section className="admin-delivery-dialog" role="dialog" aria-modal="true" aria-labelledby="driver-profile-title">
            <div className="admin-dialog-heading">
              <div><span>Driver profile</span><h2 id="driver-profile-title">{selectedDriver.name}</h2></div>
              <button type="button" className="admin-icon-button" onClick={() => setSelectedDriver(null)} aria-label="Close driver profile"><X size={18} /></button>
            </div>
            <dl>
              <div><dt>Vehicle</dt><dd>{selectedDriver.vehicle || '—'}</dd></div>
              <div><dt>Operating zone</dt><dd>{selectedDriver.zone || '—'}</dd></div>
              <div><dt>Email</dt><dd>{selectedDriver.email || '—'}</dd></div>
              <div><dt>Phone</dt><dd>{selectedDriver.phone || '—'}</dd></div>
              <div><dt>Current status</dt><dd>{selectedDriver.isTracking && selectedDriver.locationUpdatedAt && now - new Date(selectedDriver.locationUpdatedAt).getTime() < 90_000 ? 'On duty · sharing location' : selectedDriver.routeStatus === 'IN_PROGRESS' ? 'On route' : 'Offline'}</dd></div>
              <div><dt>Last GPS update</dt><dd>{selectedDriver.isTracking && selectedDriver.locationUpdatedAt ? formatRelativeTime(selectedDriver.locationUpdatedAt, now) : 'Not sharing'}</dd></div>
              <div><dt>Dispatch match</dt><dd>{stops.some(stop => stop.assignedDriverId === selectedDriver.id && !isDelivered(stop)) ? 'Rider found' : 'No active delivery'}</dd></div>
              <div><dt>Assigned deliveries</dt><dd>{stops.filter(stop => stop.assignedDriverId === selectedDriver.id && !isDelivered(stop)).length}</dd></div>
            </dl>
            {selectedDriver.isTracking
              && selectedDriver.locationUpdatedAt
              && now - new Date(selectedDriver.locationUpdatedAt).getTime() < 90_000
              && Number.isFinite(selectedDriver.lat)
              && Number.isFinite(selectedDriver.lng) && (
              <button
                type="button"
                className="admin-primary-button"
                onClick={() => {
                  onTrackDriver(selectedDriver.id);
                  setSelectedDriver(null);
                }}
              >
                Track driver on map
              </button>
            )}
            {!isPreviewSession && selectedDriver.ownerAdminId === currentUser.id && (
              <DirectDriverChatPanel
                key={selectedDriver.id}
                driverId={selectedDriver.id}
                adminId={currentUser.id}
                currentUserId={currentUser.id}
                role="ADMIN"
                peerName={selectedDriver.name}
                request={request}
                isDarkMode={isDarkMode}
              />
            )}
          </section>
        </div>
      )}
    </main>
  );
}
