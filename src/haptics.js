export function vibrateToggle() {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    return navigator.vibrate(18) !== false;
  } catch (error) {
    console.warn('Toggle vibration could not start:', error);
    return false;
  }
}
