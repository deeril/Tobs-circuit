import assert from 'node:assert/strict';
import test from 'node:test';
import { getRealtimeSocketTransportOptions } from '../src/realtime-socket.js';

test('production realtime sockets use WebSocket without polling fallback', () => {
  assert.deepEqual(getRealtimeSocketTransportOptions(true), {
    transports: ['websocket']
  });
});

test('development realtime sockets retain polling fallback', () => {
  assert.deepEqual(getRealtimeSocketTransportOptions(false), {
    transports: ['websocket', 'polling'],
    tryAllTransports: true
  });
});
