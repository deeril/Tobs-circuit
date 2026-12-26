import { NOTIFICATION_SOUND_OPTIONS } from './notification-sounds.js';
import BrowserNotificationSettings from './BrowserNotificationSettings.jsx';

export default function NotificationSoundSettings({
  idPrefix,
  request,
  userId,
  soundId,
  onSoundChange,
  onEnableSound,
  onPreviewSound,
  audioReady,
  audioError,
  preferenceError
}) {
  const selectId = `${idPrefix}-notification-sound`;
  const handleSoundChange = event => {
    const nextSound = event.target.value;
    onSoundChange(nextSound);
    onPreviewSound(nextSound);

  };

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-black text-slate-950">Notification sound</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Choose a sound for incoming calls, chat messages, ride updates, and new ride offers.
            {' '}Playback uses this device&apos;s sound or media volume.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onEnableSound}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-violet-200 px-3 py-2 text-xs font-extrabold text-violet-800 hover:bg-violet-50"
          >
            {audioReady ? 'Sound enabled' : 'Enable sound'}
          </button>
        </div>
      </div>
      <label htmlFor={selectId} className="mt-4 block text-xs font-bold text-slate-700">
        Sound style
        <select
          id={selectId}
          value={soundId}
          onChange={handleSoundChange}
          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-violet-600 focus:bg-white"
        >
          {NOTIFICATION_SOUND_OPTIONS.map(option => (
            <option key={option.id} value={option.id}>{option.label}</option>
          ))}
        </select>
      </label>
      {preferenceError && (
        <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{preferenceError}</p>
      )}
      {audioError && (
        <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{audioError}</p>
      )}
      <BrowserNotificationSettings key={userId} request={request} userId={userId} />
    </section>
  );
}
