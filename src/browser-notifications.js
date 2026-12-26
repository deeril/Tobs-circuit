const PREFERENCE_PREFIX = 'droplag.browser-notifications.';

export function areBrowserNotificationsEnabled(userId) {
  if (!userId) return false;
  try {
    return window.localStorage.getItem(`${PREFERENCE_PREFIX}${userId}`) === 'enabled';
  } catch (error) {
    console.warn('Could not read the browser notification preference:', error);
    return false;
  }
}

function saveBrowserNotificationPreference(userId, enabled) {
  if (!userId) throw new Error('Sign in before enabling browser notifications.');
  try {
    window.localStorage.setItem(
      `${PREFERENCE_PREFIX}${userId}`,
      enabled ? 'enabled' : 'disabled'
    );
  } catch (error) {
    console.error('Could not save the browser notification preference:', error);
    throw new Error('This device could not save the browser notification preference.');
  }
}

export async function registerNotificationServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('This browser does not support background notifications.');
  }
  const baseUrl = import.meta.env?.BASE_URL || '/';
  return navigator.serviceWorker.register(`${baseUrl}sw.js`, { scope: baseUrl });
}

export async function showBrowserNotification(title, options = {}) {
  if (!areBrowserNotificationsEnabled(options.userId)
    || typeof Notification === 'undefined'
    || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker?.ready;
  const baseUrl = import.meta.env?.BASE_URL || '/';
  const notificationOptions = {
    body: options.body || '',
    icon: `${baseUrl}droplag-logo.png`,
    badge: `${baseUrl}droplag-logo.png`,
    tag: options.tag || '',
    data: { url: options.url || baseUrl }
  };
  if (registration?.showNotification) {
    await registration.showNotification(title, notificationOptions);
  } else {
    new Notification(title, notificationOptions);
  }
  return true;
}

export async function enableBrowserNotifications(request, userId) {
  if (typeof Notification === 'undefined') {
    throw new Error('This browser does not support system notifications.');
  }
  const isAppleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isInstalledApp = navigator.standalone === true
    || (typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches);
  if (isAppleMobile && !isInstalledApp) {
    throw new Error('On iPhone or iPad, add DropLag to your Home Screen, open it there, then enable notifications.');
  }
  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked. Allow them in this browser’s site settings.'
      : 'Allow notifications in the browser prompt to continue.');
  }

  saveBrowserNotificationPreference(userId, true);
  let registration;
  try {
    registration = await registerNotificationServiceWorker();
  } catch (error) {
    console.error('Could not register the notification service worker:', error);
    return {
      status: `App-open notifications are enabled. Background notifications are unavailable: ${error.message}`
    };
  }
  let pushConfig;
  try {
    pushConfig = await request('/api/push/config');
  } catch (error) {
    console.error('Could not check server push configuration:', error);
    return {
      status: `App-open notifications are enabled. Background push setup could not be checked: ${error.message}`
    };
  }
  if (!pushConfig.enabled) {
    return {
      status: 'Browser alerts are enabled while the app is open. Background alerts need Web Push keys configured on the server.'
    };
  }
  if (!registration.pushManager) {
    return { status: 'Browser alerts are enabled while the app is open. This browser does not support background push.' };
  }

  const existingSubscription = await registration.pushManager.getSubscription();
  const subscription = existingSubscription || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeApplicationServerKey(pushConfig.publicKey)
  });
  await request('/api/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify(subscription)
  });
  return { status: 'Browser alerts are enabled, including when the app is in the background.' };
}

export async function disableBrowserNotifications(request, userId) {
  saveBrowserNotificationPreference(userId, false);
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return { status: 'Browser notifications are disabled on this device.' };
  let requestError;
  try {
    await request('/api/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify(subscription)
    });
  } catch (error) {
    requestError = error;
  }
  await subscription.unsubscribe();
  if (requestError) throw requestError;
  return { status: 'Browser notifications are disabled on this device.' };
}

function decodeApplicationServerKey(key) {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
