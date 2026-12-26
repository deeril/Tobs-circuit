const PUSH_ENDPOINT_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com'
];

export function getWebPushConfig(environment = process.env) {
  const publicKey = environment.WEB_PUSH_PUBLIC_KEY || '';
  const privateKey = environment.WEB_PUSH_PRIVATE_KEY || '';
  const subject = environment.WEB_PUSH_SUBJECT || '';
  const anyConfigured = Boolean(publicKey || privateKey || subject);
  if (!anyConfigured) return { enabled: false, publicKey: '', privateKey: '', subject: '' };
  if (!publicKey || !privateKey || !subject) {
    throw new Error('Set WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY, and WEB_PUSH_SUBJECT together.');
  }
  return { enabled: true, publicKey, privateKey, subject };
}

export function parseWebPushSubscription(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('A browser push subscription is required.');
  }
  const endpoint = typeof value.endpoint === 'string' ? value.endpoint : '';
  const p256dh = value.keys?.p256dh;
  const auth = value.keys?.auth;
  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new TypeError('The browser push endpoint is invalid.');
  }
  const isAllowedHost = PUSH_ENDPOINT_HOSTS.includes(endpointUrl.hostname)
    || endpointUrl.hostname.endsWith('.notify.windows.com');
  if (endpointUrl.protocol !== 'https:' || !isAllowedHost
    || endpointUrl.username || endpointUrl.password || endpointUrl.port
    || endpoint.length > 2048) {
    throw new TypeError('The browser push endpoint is not supported.');
  }
  if (typeof p256dh !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)
    || typeof auth !== 'string' || !/^[A-Za-z0-9_-]{20,32}$/.test(auth)) {
    throw new TypeError('The browser push encryption keys are invalid.');
  }
  return { endpoint, p256dh, auth };
}
