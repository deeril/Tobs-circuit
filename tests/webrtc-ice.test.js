import assert from 'node:assert/strict';
import test from 'node:test';
import { getXirsysIceServers } from '../server/webrtc-ice.js';

test('Xirsys issues short-lived WebRTC ICE credentials server-side', async () => {
  let requestUrl;
  let requestOptions;
  const iceServers = [{
    urls: ['stun:turn.example.test', 'turn:turn.example.test:3478?transport=udp'],
    username: 'temporary-user',
    credential: 'temporary-secret'
  }];
  const result = await getXirsysIceServers({
    ident: 'account-id',
    secret: 'account-secret',
    channel: 'drop-lag',
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return new Response(JSON.stringify({ s: 'ok', v: { iceServers } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  assert.equal(requestUrl, 'https://global.xirsys.net/_turn/drop-lag?webrtc=1&expire=3600');
  assert.equal(requestOptions.method, 'PUT');
  assert.equal(
    requestOptions.headers.Authorization,
    `Basic ${Buffer.from('account-id:account-secret').toString('base64')}`
  );
  assert.deepEqual(result, iceServers);
});

test('Xirsys configuration and credential failures are explicit', async () => {
  await assert.rejects(
    getXirsysIceServers({ ident: 'account-id', channel: 'drop-lag' }),
    error => error.status === 503 && /not fully configured/i.test(error.message)
  );
  await assert.rejects(
    getXirsysIceServers({
      ident: 'account-id',
      secret: 'account-secret',
      channel: 'drop-lag',
      fetchImpl: async () => new Response(JSON.stringify({ s: 'error' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }),
    error => error.status === 503 && /no usable temporary/i.test(error.message)
  );
});
