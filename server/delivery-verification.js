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

export function getDeliveryCodeSendState(existing, now = Date.now()) {
  const windowStart = existing?.last_sent_at || existing?.created_at;
  const elapsedSinceSend = windowStart
    ? now - new Date(windowStart).getTime()
    : Infinity;
  const sendCount = Number(existing?.send_count) || 0;
  const successfulSendCount = Math.max(
    0,
    sendCount - (existing && !existing.sent_at ? 1 : 0)
  );
  const withinWindow = elapsedSinceSend < 60 * 60 * 1000;

  return {
    cooldown: Boolean(existing?.last_sent_at) && elapsedSinceSend < 60_000,
    limitReached: Boolean(existing) && withinWindow && successfulSendCount >= 5,
    nextSendCount: withinWindow ? successfulSendCount + 1 : 1
  };
}

export async function persistAndSendDeliveryCode(
  { client, deliveryId, codeHash, phoneHash, sendCount, phone, code },
  { sendSms = sendDeliveryCodeSms } = {}
) {
  await client.query('SAVEPOINT delivery_code_issue');
  try {
    await client.query(`
      INSERT INTO delivery_verification_codes
        (delivery_id, code_hash, recipient_phone_hash, expires_at, sent_at,
         failed_attempts, send_count, last_sent_at, verified_at)
      VALUES ($1, $2, $3, NOW() + INTERVAL '7 days', NULL, 0, $4, NULL, NULL)
      ON CONFLICT (delivery_id) DO UPDATE SET
        code_hash = EXCLUDED.code_hash,
        recipient_phone_hash = EXCLUDED.recipient_phone_hash,
        expires_at = EXCLUDED.expires_at,
        sent_at = NULL,
        failed_attempts = 0,
        send_count = $4,
        verified_at = NULL
    `, [deliveryId, codeHash, phoneHash, sendCount]);

    await sendSms({ phone, code });
    await client.query(`
      UPDATE delivery_verification_codes
      SET sent_at = NOW(), last_sent_at = NOW()
      WHERE delivery_id = $1 AND code_hash = $2
    `, [deliveryId, codeHash]);
    await client.query('RELEASE SAVEPOINT delivery_code_issue');
  } catch (error) {
    try {
      await client.query('ROLLBACK TO SAVEPOINT delivery_code_issue');
      await client.query('RELEASE SAVEPOINT delivery_code_issue');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Delivery code sending failed and its database changes could not be rolled back.'
      );
    }
    throw error;
  }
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
    const responseText = await result.text();
    let providerError;
    try {
      providerError = JSON.parse(responseText);
    } catch (parseError) {
      if (!(parseError instanceof SyntaxError)) throw parseError;
    }
    const providerCode = Number.isInteger(providerError?.code)
      ? ` Twilio error ${providerError.code}`
      : '';
    const providerMessage = typeof providerError?.message === 'string'
      ? `: ${providerError.message.trim().slice(0, 240)}`
      : '';
    const error = new Error(
      `The SMS provider rejected the delivery code (HTTP ${result.status}).${providerCode}${providerMessage}`
    );
    error.status = 503;
    throw error;
  }
}
