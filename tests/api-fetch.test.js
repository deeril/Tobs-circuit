import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchWithRetry } from '../src/api-fetch.js';

test('read-only fetch retries transient responses', async () => {
  const previousFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    return new Response(attempts === 1 ? 'Unavailable' : 'OK', {
      status: attempts === 1 ? 503 : 200
    });
  };

  try {
    const response = await fetchWithRetry('https://example.test/api/status', {}, {
      retries: 1,
      timeoutMs: 1_000
    });
    assert.equal(response.status, 200);
    assert.equal(attempts, 2);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('mutating fetch is not retried', async () => {
  const previousFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    return new Response('Unavailable', { status: 503 });
  };

  try {
    const response = await fetchWithRetry('https://example.test/api/action', {
      method: 'POST'
    }, {
      retries: 2,
      timeoutMs: 1_000
    });
    assert.equal(response.status, 503);
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
