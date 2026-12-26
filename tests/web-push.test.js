import assert from 'node:assert/strict';
import test from 'node:test';
import { getWebPushConfig, parseWebPushSubscription } from '../server/web-push.js';

test('web push config is disabled when no VAPID values are supplied', () => {
  assert.deepEqual(getWebPushConfig({}), {
    enabled: false,
    publicKey: '',
    privateKey: '',
    subject: ''
  });
});

test('web push config requires its public key, private key, and subject together', () => {
  assert.throws(
    () => getWebPushConfig({ WEB_PUSH_PUBLIC_KEY: 'public' }),
    /Set WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY, and WEB_PUSH_SUBJECT together/
  );
  assert.deepEqual(getWebPushConfig({
    WEB_PUSH_PUBLIC_KEY: 'public',
    WEB_PUSH_PRIVATE_KEY: 'private',
    WEB_PUSH_SUBJECT: 'mailto:push@example.com'
  }), {
    enabled: true,
    publicKey: 'public',
    privateKey: 'private',
    subject: 'mailto:push@example.com'
  });
});

test('browser push subscriptions accept supported HTTPS push services only', () => {
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/subscription-token',
    keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) }
  };
  assert.deepEqual(parseWebPushSubscription(subscription), {
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth
  });
  assert.throws(
    () => parseWebPushSubscription({ ...subscription, endpoint: 'http://fcm.googleapis.com/push' }),
    /endpoint is not supported/
  );
  assert.throws(
    () => parseWebPushSubscription({ ...subscription, endpoint: 'https://127.0.0.1/push' }),
    /endpoint is not supported/
  );
});
