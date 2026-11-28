import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDeliveryCode,
  hashDeliveryCode,
  hashRecipientPhone,
  normalizeRecipientPhone,
  sendDeliveryCodeSms,
  verifyDeliveryCode
} from '../server/delivery-verification.js';

describe('delivery verification helpers', () => {
  it('normalizes Nigerian and international phone numbers', () => {
    assert.equal(normalizeRecipientPhone('0801 234 5678'), '+2348012345678');
    assert.equal(normalizeRecipientPhone('00234-801-234-5678'), '+2348012345678');
    assert.equal(normalizeRecipientPhone('+1 (415) 555-2671'), '+14155552671');
    assert.equal(normalizeRecipientPhone('not a phone number'), null);
  });

  it('generates six-digit codes and verifies keyed hashes', () => {
    const deliveryId = 'delivery-1';
    const code = generateDeliveryCode();
    const secret = 'test-secret';
    const codeHash = hashDeliveryCode(deliveryId, code, secret);

    assert.match(code, /^\d{6}$/);
    assert.equal(verifyDeliveryCode(deliveryId, code, codeHash, secret), true);
    assert.equal(verifyDeliveryCode(deliveryId, '000000', codeHash, secret), false);
    assert.equal(verifyDeliveryCode('other-delivery', code, codeHash, secret), false);
    assert.match(hashRecipientPhone('+2348012345678', secret), /^[a-f0-9]{64}$/);
  });

  it('sends an SMS using the configured Twilio Messaging Service', async () => {
    let requestOptions;
    await sendDeliveryCodeSms(
      { phone: '+2348012345678', code: '123456' },
      {
        environment: {
          TWILIO_ACCOUNT_SID: 'AC123',
          TWILIO_API_KEY: 'SK123',
          TWILIO_API_SECRET: 'secret',
          TWILIO_MESSAGING_SERVICE_SID: 'MG123'
        },
        fetchImpl: async (url, options) => {
          requestOptions = { url, ...options };
          return { ok: true };
        }
      }
    );

    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.body.get('To'), '+2348012345678');
    assert.equal(requestOptions.body.get('MessagingServiceSid'), 'MG123');
    assert.match(requestOptions.body.get('Body'), /123456/);
  });

  it('fails explicitly when SMS sender configuration is missing or rejected', async () => {
    await assert.rejects(
      sendDeliveryCodeSms({ phone: '+2348012345678', code: '123456' }, { environment: {} }),
      /SMS is not configured/
    );
    await assert.rejects(
      sendDeliveryCodeSms(
        { phone: '+2348012345678', code: '123456' },
        {
          environment: {
            TWILIO_ACCOUNT_SID: 'AC123',
            TWILIO_API_KEY: 'SK123',
            TWILIO_API_SECRET: 'secret',
            TWILIO_FROM_NUMBER: '+14155552671'
          },
          fetchImpl: async () => ({ ok: false, status: 400 })
        }
      ),
      error => error.status === 503 && /SMS provider rejected/.test(error.message)
    );
  });
});
