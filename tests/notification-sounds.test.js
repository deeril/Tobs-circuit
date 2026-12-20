import assert from 'node:assert/strict';
import test from 'node:test';
import {
  playNotificationSound,
  playRiderSearchSound,
  startCallRingingTone,
  startRiderSearchSound,
  unlockNotificationAudio
} from '../src/notification-sounds.js';

test('notification preview schedules audible tones on a running audio context', () => {
  const frequencies = [];
  const gainLevels = [];
  const audioContext = {
    state: 'running',
    currentTime: 1,
    destination: {},
    createOscillator() {
      return {
        frequency: { set value(value) { frequencies.push(value); } },
        connect() {},
        start() {},
        stop() {}
      };
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(value) { gainLevels.push(value); },
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  };

  playNotificationSound(audioContext, 'bell');

  assert.deepEqual(frequencies, [1046, 1318]);
  assert.deepEqual(gainLevels, [0.85, 0.85]);
});

test('rider search sounds distinguish searching from found and no-rider alerts', () => {
  const frequencies = [];
  const gainLevels = [];
  const audioContext = {
    state: 'running',
    currentTime: 1,
    destination: {},
    createOscillator() {
      return {
        frequency: { set value(value) { frequencies.push(value); } },
        connect() {},
        start() {},
        stop() {}
      };
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(value) { gainLevels.push(value); },
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  };

  playRiderSearchSound(audioContext, 'searching');
  assert.deepEqual(frequencies, [587, 784]);
  assert.deepEqual(gainLevels, [0.28, 0.28]);

  frequencies.length = 0;
  gainLevels.length = 0;
  playRiderSearchSound(audioContext, 'found');
  assert.deepEqual(frequencies, [880, 1174, 1568]);
  assert.deepEqual(gainLevels, [0.95, 0.95, 0.95]);

  frequencies.length = 0;
  gainLevels.length = 0;
  playRiderSearchSound(audioContext, 'notFound');
  assert.deepEqual(frequencies, [988, 659, 988]);
  assert.deepEqual(gainLevels, [0.95, 0.95, 0.95]);
});

test('rider search sound repeats quietly until stopped', () => {
  const previousWindow = globalThis.window;
  const frequencies = [];
  const clearedIntervals = [];
  let intervalCallback;
  let intervalDelay;
  globalThis.window = {
    setInterval(callback, delay) {
      intervalCallback = callback;
      intervalDelay = delay;
      return 31;
    },
    clearInterval(id) {
      clearedIntervals.push(id);
    }
  };
  const audioContext = {
    state: 'running',
    currentTime: 1,
    destination: {},
    createOscillator() {
      return {
        frequency: { set value(value) { frequencies.push(value); } },
        connect() {},
        start() {},
        stop() {}
      };
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  };

  try {
    const stopSearchSound = startRiderSearchSound(audioContext);
    assert.deepEqual(frequencies, [587, 784]);
    assert.equal(intervalDelay, 10_000);
    intervalCallback();
    assert.deepEqual(frequencies, [587, 784, 587, 784]);
    stopSearchSound();
    assert.deepEqual(clearedIntervals, [31]);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('outgoing call ringback repeats until its cleanup function is called', () => {
  const previousWindow = globalThis.window;
  const frequencies = [];
  const oscillatorStops = [];
  const clearedIntervals = [];
  const gainLevels = [];
  let intervalCallback;
  let intervalDelay;
  globalThis.window = {
    setInterval(callback, delay) {
      intervalCallback = callback;
      intervalDelay = delay;
      return 23;
    },
    clearInterval(id) {
      clearedIntervals.push(id);
    }
  };
  const audioContext = {
    state: 'running',
    currentTime: 1,
    destination: {},
    createOscillator() {
      return {
        frequency: { set value(value) { frequencies.push(value); } },
        connect() {},
        start() {},
        stop(time) { oscillatorStops.push(time); }
      };
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(value) { gainLevels.push(value); },
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  };

  try {
    const stopRinging = startCallRingingTone(audioContext);
    assert.deepEqual(frequencies, [440, 480]);
    assert.deepEqual(gainLevels, [0.68, 0.68]);
    assert.equal(intervalDelay, 3_000);

    intervalCallback();
    assert.deepEqual(frequencies, [440, 480, 440, 480]);

    stopRinging();
    stopRinging();
    assert.deepEqual(clearedIntervals, [23]);
    assert.equal(oscillatorStops.length, 8);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('notification audio unlock resumes a suspended context from a user action', async () => {
  const previousWindow = globalThis.window;
  let resumeCount = 0;
  globalThis.window = {
    AudioContext: class {
      state = 'suspended';

      async resume() {
        resumeCount += 1;
        this.state = 'running';
      }
    }
  };
  const audioRef = { current: null };

  try {
    const audioContext = await unlockNotificationAudio(audioRef);
    assert.equal(audioContext.state, 'running');
    assert.equal(resumeCount, 1);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
