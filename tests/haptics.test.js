import assert from 'node:assert/strict';
import test from 'node:test';
import { vibrateToggle } from '../src/haptics.js';

function replaceNavigator(value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value
  });
  return () => {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  };
}

test('toggle vibration uses a short device vibration when supported', () => {
  let pattern;
  const restore = replaceNavigator({
    vibrate(value) {
      pattern = value;
      return true;
    }
  });
  try {
    assert.equal(vibrateToggle(), true);
    assert.equal(pattern, 18);
  } finally {
    restore();
  }
});

test('toggle vibration is a safe no-op when the browser lacks vibration support', () => {
  const restore = replaceNavigator({});
  try {
    assert.equal(vibrateToggle(), false);
  } finally {
    restore();
  }
});
