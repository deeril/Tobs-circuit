import { normalizeRecipientPhone } from './delivery-verification.js';

function termiiEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(String(baseUrl || '').trim());
  } catch {
    throw new TypeError('Termii base URL is not configured correctly.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new TypeError('Termii base URL must be a secure HTTPS URL.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/sms/send`;
  url.search = '';
  url.hash = '';
  return url;
}

export async function sendTermiiSms({
  apiKey,
  baseUrl,
  senderId,
  phone,
  message,
  fetchImpl = fetch
}) {
  const key = String(apiKey || '').trim();
  const sender = String(senderId || '').trim();
  const normalizedPhone = normalizeRecipientPhone(phone);
  const text = String(message || '').trim();
  if (!key || !sender || !baseUrl) {
    const error = new Error('Termii SMS is not fully configured on the server.');
    error.status = 503;
    throw error;
  }
  if (!/^[A-Za-z0-9]{3,11}$/.test(sender)) {
    throw new TypeError('The Termii sender ID must contain 3 to 11 letters or numbers.');
  }
  if (!normalizedPhone || !text || text.length > 2000) {
    throw new TypeError('The SMS recipient or message is invalid.');
  }

  const response = await fetchImpl(termiiEndpoint(baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      api_key: key,
      to: normalizedPhone.slice(1),
      from: sender,
      sms: text,
      type: 'plain',
      channel: 'dnd'
    }),
    signal: AbortSignal.timeout(10_000)
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error('Termii returned an invalid SMS response.');
    error.status = 503;
    throw error;
  }
  if (!response.ok || typeof payload?.message_id !== 'string' || !payload.message_id) {
    const error = new Error(`Termii could not accept the SMS request (HTTP ${response.status}).`);
    error.status = 503;
    throw error;
  }
  return { messageId: payload.message_id };
}
