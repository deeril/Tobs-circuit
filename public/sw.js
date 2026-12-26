self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch (error) {
    console.warn('Push notification payload was not valid JSON:', error);
  }
  const title = payload.title || 'DropLag update';
  const icon = new URL('droplag-logo.png', self.registration.scope).href;
  const options = {
    body: payload.body || 'You have a new update.',
    icon,
    badge: icon,
    tag: payload.tag || '',
    data: { url: payload.url || new URL('./', self.registration.scope).href }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const scopeUrl = new URL(self.registration.scope);
  const targetUrl = new URL(event.notification.data?.url || './', scopeUrl);
  if (targetUrl.origin !== scopeUrl.origin || !targetUrl.pathname.startsWith(scopeUrl.pathname)) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === targetUrl.origin) {
        await client.navigate(targetUrl.href);
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl.href);
  })());
});
