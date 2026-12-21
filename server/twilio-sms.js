import crypto from 'node:crypto';
import { normalizeRecipientPhone } from './delivery-verification.js';

export function twilioStatusCallbackUrl(appBaseUrl) {
  const baseUrl = String(appBaseUrl || '').trim();
  if (!baseUrl) return '';
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/webhooks/twilio/sms-status`;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

export function validateTwilioSignature({
  authToken,
  signature,
  url,
  params
}) {
  if (!authToken) return false;
  const sortedParams = Object.entries(params || {})
    .sort(([left], [right]) => left.localeCompare(right))
    .reduce((value, [key, param]) => `${value}${key}${String(param ?? '')}`, String(url || '').trim());
  const expected = crypto.createHmac('sha1', authToken).update(sortedParams).digest('base64');
  const provided = Buffer.from(String(signature || '').trim());
  const actual = Buffer.from(expected);
  return provided.length === actual.length && crypto.timingSafeEqual(provided, actual);
}

export async function sendTwilioSms({
  accountSid,
  authToken,
  from,
  messagingServiceSid,
  statusCallbackUrl,
  phone,
  message,
  fetchImpl = fetch
}) {
  const sid = String(accountSid || '').trim();
  const token = String(authToken || '').trim();
  const sender = String(from || '').trim();
  const serviceSid = String(messagingServiceSid || '').trim();
  const normalizedPhone = normalizeRecipientPhone(phone);
  const text = String(message || '').trim();

  if (!sid || !token || (!sender && !serviceSid)) {
    const error = new Error('Twilio SMS is not fully configured on the server.');
    error.status = 503;
    throw error;
  }
  if (!normalizedPhone || !text || text.length > 1600) {
    throw new TypeError('The SMS recipient or message is invalid.');
  }

  const payload = new URLSearchParams({
    To: normalizedPhone,
    Body: text
  });
  if (serviceSid) payload.set('MessagingServiceSid', serviceSid);
  else payload.set('From', sender);
  if (statusCallbackUrl) payload.set('StatusCallback', statusCallbackUrl);

  const response = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: payload,
      signal: AbortSignal.timeout(10_000)
    }
  );

  let result;
  try {
    result = await response.json();
  } catch {
    const error = new Error('Twilio returned an invalid SMS response.');
    error.status = 502;
    throw error;
  }
  if (!response.ok || typeof result?.sid !== 'string' || !result.sid) {
    const error = new Error(`Twilio could not accept the SMS request (HTTP ${response.status}).`);
    error.status = 502;
    throw error;
  }
  return { messageId: result.sid };
}
