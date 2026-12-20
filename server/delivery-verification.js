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
  return String(crypto.randomInt(0, 10_000)).padStart(4, '0');
}

export function getDeliveryCodeLength(stop) {
  return Number(stop?.deliveryVerificationCodeLength) === 4 ? 4 : 6;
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

export function verifyDeliveryCode(deliveryId, code, codeHash, secret, codeLength = 4) {
  if (![4, 6].includes(codeLength)
    || typeof code !== 'string'
    || !new RegExp(`^\\d{${codeLength}}$`).test(code)
    || typeof codeHash !== 'string' || !/^[a-f0-9]{64}$/i.test(codeHash)) {
    return false;
  }
  const expected = hashDeliveryCode(deliveryId, code, secret);
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(codeHash));
}

function deliveryCodeEncryptionKey(secret) {
  return crypto.createHash('sha256')
    .update('tobs-delivery-code-encryption:v1:')
    .update(secret)
    .digest();
}

export function encryptDeliveryCode(deliveryId, code, secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deliveryCodeEncryptionKey(secret), iv);
  cipher.setAAD(Buffer.from(deliveryId));
  const ciphertext = Buffer.concat([
    cipher.update(code, 'utf8'),
    cipher.final()
  ]);
  return {
    codeCiphertext: ciphertext.toString('base64'),
    codeIv: iv.toString('base64'),
    codeAuthTag: cipher.getAuthTag().toString('base64')
  };
}

export function decryptDeliveryCode(deliveryId, { codeCiphertext, codeIv, codeAuthTag }, secret) {
  if (![codeCiphertext, codeIv, codeAuthTag].every(value => typeof value === 'string' && value)) {
    throw new TypeError('Encrypted delivery code data is incomplete.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deliveryCodeEncryptionKey(secret),
    Buffer.from(codeIv, 'base64')
  );
  decipher.setAAD(Buffer.from(deliveryId));
  decipher.setAuthTag(Buffer.from(codeAuthTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(codeCiphertext, 'base64')),
    decipher.final()
  ]).toString('utf8');
}

export function getDeliveryCodeIssueState(existing, now = Date.now()) {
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

export async function persistDeliveryCode(
  {
    client,
    deliveryId,
    codeHash,
    phoneHash,
    sendCount,
    codeCiphertext,
    codeIv,
    codeAuthTag
  }
) {
  await client.query('SAVEPOINT delivery_code_issue');
  try {
    await client.query(`
      INSERT INTO delivery_verification_codes
        (delivery_id, code_hash, recipient_phone_hash, expires_at, sent_at,
         failed_attempts, send_count, last_sent_at, verified_at,
         code_ciphertext, code_iv, code_auth_tag)
      VALUES ($1, $2, $3, NOW() + INTERVAL '7 days', NULL, 0, $4, NULL, NULL,
        $5, $6, $7)
      ON CONFLICT (delivery_id) DO UPDATE SET
        code_hash = EXCLUDED.code_hash,
        recipient_phone_hash = EXCLUDED.recipient_phone_hash,
        expires_at = EXCLUDED.expires_at,
        sent_at = NULL,
        failed_attempts = 0,
        send_count = $4,
        verified_at = NULL,
        code_ciphertext = EXCLUDED.code_ciphertext,
        code_iv = EXCLUDED.code_iv,
        code_auth_tag = EXCLUDED.code_auth_tag
    `, [deliveryId, codeHash, phoneHash, sendCount, codeCiphertext, codeIv, codeAuthTag]);

    await client.query('RELEASE SAVEPOINT delivery_code_issue');
  } catch (error) {
    try {
      await client.query('ROLLBACK TO SAVEPOINT delivery_code_issue');
      await client.query('RELEASE SAVEPOINT delivery_code_issue');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Delivery code generation failed and its database changes could not be rolled back.'
      );
    }
    throw error;
  }
}

export async function markDeliveryCodeSent(client, deliveryId, codeHash) {
  const { rowCount } = await client.query(`
    UPDATE delivery_verification_codes
    SET sent_at = NOW(), last_sent_at = NOW()
    WHERE delivery_id = $1 AND code_hash = $2 AND sent_at IS NULL
  `, [deliveryId, codeHash]);
  if (rowCount !== 1) {
    throw new Error('The delivery code could not be activated after SMS acceptance.');
  }
}
