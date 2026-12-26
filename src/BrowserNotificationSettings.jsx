import { useState } from 'react';
import {
  areBrowserNotificationsEnabled,
  disableBrowserNotifications,
  enableBrowserNotifications
} from './browser-notifications.js';

export default function BrowserNotificationSettings({ request, userId }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(() => (
    areBrowserNotificationsEnabled(userId)
      ? 'Browser notifications are enabled on this device.'
      : ''
  ));
  const [error, setError] = useState('');
  const [enabled, setEnabled] = useState(() => areBrowserNotificationsEnabled(userId));

  const enableNotifications = async () => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await enableBrowserNotifications(request, userId);
      setEnabled(true);
      setStatus(result.status);
    } catch (enableError) {
      console.error('Could not enable browser notifications:', enableError);
      setError(enableError.message || 'Browser notifications could not be enabled.');
    } finally {
      setBusy(false);
    }
  };

  const disableNotifications = async () => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await disableBrowserNotifications(request, userId);
      setEnabled(false);
      setStatus(result.status);
    } catch (disableError) {
      console.error('Could not disable browser notifications:', disableError);
      setError(disableError.message || 'Browser notifications could not be disabled.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">App notifications</h3>
          <p className="mt-1 text-xs text-slate-500">
            Get alerts for incoming calls, delivery offers, and new messages.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void enableNotifications()}
            disabled={busy}
            className="min-h-10 rounded-xl border border-violet-200 px-3 py-2 text-xs font-extrabold text-violet-800 hover:bg-violet-50 disabled:opacity-50"
          >
            {busy ? 'Working…' : enabled ? 'Notifications enabled' : 'Enable notifications'}
          </button>
          <button
            type="button"
            onClick={() => void disableNotifications()}
            disabled={busy}
            className="min-h-10 rounded-xl border border-slate-200 px-3 py-2 text-xs font-extrabold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            Disable
          </button>
        </div>
      </div>
      {status && <p role="status" className="mt-2 text-xs font-semibold text-emerald-700">{status}</p>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p>}
    </div>
  );
}
