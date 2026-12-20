export const NOTIFICATION_SOUND_OPTIONS = [
  { id: 'classic', label: 'Classic chime' },
  { id: 'bell', label: 'Bright bell' },
  { id: 'digital', label: 'Digital' },
  { id: 'soft', label: 'Soft tones' },
  { id: 'pulse', label: 'Double pulse' }
];

const STORAGE_PREFIX = 'droplag.notification-sound.';
const NOTIFICATION_TONE_GAIN = 0.85;
const RINGBACK_TONE_GAIN = 0.68;
const RIDER_SEARCH_TONE_GAIN = 0.28;
const RIDER_SEARCH_ALERT_GAIN = 0.95;

function vibrateForNotification(pattern) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch (error) {
    console.warn('The device vibration notification could not start:', error);
  }
}

export function getSavedNotificationSound(userId) {
  if (!userId) return 'classic';
  try {
    const savedSound = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    return NOTIFICATION_SOUND_OPTIONS.some(option => option.id === savedSound) ? savedSound : 'classic';
  } catch (error) {
    console.warn('Could not load notification sound preference:', error);
    return 'classic';
  }
}

export function saveNotificationSound(userId, soundId) {
  if (!userId) throw new Error('Sign in before saving a notification sound preference.');
  if (!NOTIFICATION_SOUND_OPTIONS.some(option => option.id === soundId)) {
    throw new Error('Choose a valid notification sound.');
  }
  window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, soundId);
}

export async function unlockNotificationAudio(audioRef) {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    throw new Error('This browser does not support notification audio.');
  }
  if (!audioRef.current || audioRef.current.state === 'closed') {
    audioRef.current = new AudioContextConstructor();
  }

  const audioContext = audioRef.current;
  if (audioContext.state !== 'running') await audioContext.resume();
  if (audioContext.state !== 'running') {
    throw new Error('Audio is still blocked. Check this device’s sound settings and try again.');
  }
  return audioContext;
}

export function playNotificationSound(audioContext, soundId) {
  if (!audioContext || audioContext.state !== 'running') {
    throw new Error('Tap Enable sound before previewing notification audio.');
  }
  vibrateForNotification([120, 60, 120]);
  const toneSets = {
    classic: [[659, 0], [880, 0.18]],
    bell: [[1046, 0], [1318, 0.16]],
    digital: [[784, 0], [988, 0.12], [1174, 0.24]],
    soft: [[523, 0], [659, 0.2]],
    pulse: [[880, 0], [880, 0.16], [659, 0.32]]
  };
  const tones = toneSets[soundId] || toneSets.classic;
  const startAt = audioContext.currentTime + 0.02;
  for (const [frequency, delay] of tones) {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const toneStart = startAt + delay;
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, toneStart);
    gain.gain.linearRampToValueAtTime(NOTIFICATION_TONE_GAIN, toneStart + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, toneStart + 0.2);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(toneStart);
    oscillator.stop(toneStart + 0.21);
  }
}

export function playRiderSearchSound(audioContext, soundType) {
  if (!audioContext || audioContext.state !== 'running') {
    throw new Error('Enable notification sound before playing rider search audio.');
  }

  const soundSets = {
    searching: {
      gain: RIDER_SEARCH_TONE_GAIN,
      vibration: [80],
      tones: [[587, 0], [784, 0.14]]
    },
    found: {
      gain: RIDER_SEARCH_ALERT_GAIN,
      vibration: [350, 100, 350, 100, 600],
      tones: [[880, 0], [1174, 0.22], [1568, 0.44]]
    },
    notFound: {
      gain: RIDER_SEARCH_ALERT_GAIN,
      vibration: [250, 100, 250],
      tones: [[988, 0], [659, 0.2], [988, 0.4]]
    }
  };
  const sound = soundSets[soundType];
  if (!sound) throw new Error('Choose a valid rider search sound.');

  vibrateForNotification(sound.vibration);
  const startAt = audioContext.currentTime + 0.02;
  for (const [frequency, delay] of sound.tones) {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const toneStart = startAt + delay;
    const toneDuration = soundType === 'searching' ? 0.14 : 0.48;
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, toneStart);
    gain.gain.linearRampToValueAtTime(sound.gain, toneStart + 0.025);
    gain.gain.setValueAtTime(sound.gain, toneStart + toneDuration * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, toneStart + toneDuration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(toneStart);
    oscillator.stop(toneStart + toneDuration + 0.01);
  }
}

export function startRiderSearchSound(audioContext) {
  if (!audioContext || audioContext.state !== 'running') {
    throw new Error('Enable notification sound before starting rider search audio.');
  }
  playRiderSearchSound(audioContext, 'searching');
  const intervalId = window.setInterval(() => {
    if (audioContext.state === 'running') playRiderSearchSound(audioContext, 'searching');
  }, 10_000);
  return () => window.clearInterval(intervalId);
}

export function startCallRingingTone(audioContext) {
  if (!audioContext || audioContext.state !== 'running') {
    throw new Error('Audio is not ready to play the call ringback tone.');
  }

  let stopped = false;
  const activeOscillators = new Set();
  const playBurst = () => {
    if (stopped || audioContext.state !== 'running') return;
    vibrateForNotification([400, 180, 400]);

    const startAt = audioContext.currentTime + 0.02;
    for (const frequency of [440, 480]) {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const toneEnd = startAt + 0.55;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.linearRampToValueAtTime(RINGBACK_TONE_GAIN, startAt + 0.025);
      gain.gain.setValueAtTime(RINGBACK_TONE_GAIN, startAt + 0.4);
      gain.gain.exponentialRampToValueAtTime(0.0001, toneEnd);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.onended = () => activeOscillators.delete(oscillator);
      activeOscillators.add(oscillator);
      oscillator.start(startAt);
      oscillator.stop(toneEnd);
    }
  };

  playBurst();
  const intervalId = window.setInterval(playBurst, 3_000);
  return () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(intervalId);
    for (const oscillator of activeOscillators) {
      oscillator.stop(audioContext.currentTime + 0.02);
    }
    activeOscillators.clear();
  };
}
