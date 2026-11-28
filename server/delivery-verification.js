import crypto from 'node:crypto';

export function normalizeRecipientPhone(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  let phone = raw.replace(/[\s().-]/g, '');
  if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
  if (/^0\d{10}$/.test(phone)) phone = `+234${phone.slice(1)}`;
  if (/^234\d{10}$/.test(phone)) phone = `+${phone}`;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

export function generateDeliveryCode() {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export function hashDeliveryCode(deliveryId, code, secret) {
  return crypto.createHmac('sha256', secret)
    .update(`${deliveryId}:${code}`)
    .digest('hex');
}

export function hashRecipientPhone(phone, secret) {
  return crypto.createHmac('sha256', secret)
    .update(phone)
    .digest('hex');
}

export function verifyDeliveryCode(deliveryId, code, codeHash, secret) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)
    || typeof codeHash !== 'string' || !/^[a-f0-9]{64}$/i.test(codeHash)) {
    return false;
  }
  const expected = hashDeliveryCode(deliveryId, code, secret);
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(codeHash));
}

export async function sendDeliveryCodeSms(
  { phone, code },
  { environment = process.env, fetchImpl = fetch } = {}
) {
  const accountSid = environment.TWILIO_ACCOUNT_SID;
  const apiKey = environment.TWILIO_API_KEY;
  const apiSecret = environment.TWILIO_API_SECRET;
  const messagingServiceSid = environment.TWILIO_MESSAGING_SERVICE_SID;
  const fromNumber = environment.TWILIO_FROM_NUMBER;
  if (!accountSid || !apiKey || !apiSecret || (!messagingServiceSid && !fromNumber)) {
    throw new Error(
      'SMS is not configured. Set TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM_NUMBER in the server environment.'
    );
  }

  const body = new URLSearchParams({
    To: phone,
    Body: `Your DropLag delivery code is ${code}. Give it to your rider only when your package arrives.`
  });
  if (messagingServiceSid) body.set('MessagingServiceSid', messagingServiceSid);
  else body.set('From', fromNumber);

  const authorization = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  const result = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authorization}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body,
      signal: AbortSignal.timeout(10_000)
    }
  );

  if (!result.ok) {
    const error = new Error(`The SMS provider rejected the delivery code (HTTP ${result.status}).`);
    error.status = 503;
    throw error;
  }
}
