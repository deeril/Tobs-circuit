import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDeliveryCode,
  getDeliveryCodeSendState,
  hashDeliveryCode,
  hashRecipientPhone,
  normalizeRecipientPhone,
  persistAndSendDeliveryCode,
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

  it('limits successful sends and allows recovery from a legacy failed send', () => {
    const now = Date.parse('2026-11-29T05:00:00.000Z');
    const withinHour = '2026-11-29T04:30:00.000Z';

    assert.deepEqual(
      getDeliveryCodeSendState({
        send_count: 5,
        sent_at: withinHour,
        last_sent_at: withinHour,
        created_at: withinHour
      }, now),
      { cooldown: false, limitReached: true, nextSendCount: 6 }
    );
    assert.deepEqual(
      getDeliveryCodeSendState({
        send_count: 5,
        sent_at: null,
        last_sent_at: null,
        created_at: withinHour
      }, now),
      { cooldown: false, limitReached: false, nextSendCount: 5 }
    );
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
          fetchImpl: async () => ({
            ok: false,
            status: 400,
            text: async () => JSON.stringify({
              code: 21608,
              message: 'The number is unverified.'
            })
          })
        }
      ),
      error => error.status === 503
        && /SMS provider rejected/.test(error.message)
        && /Twilio error 21608: The number is unverified\./.test(error.message)
    );
  });

  it('rolls back the code and resend count when SMS sending fails', async () => {
    const queries = [];
    const client = {
      async query(sql) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
      }
    };

    await assert.rejects(
      persistAndSendDeliveryCode({
        client,
        deliveryId: 'delivery-1',
        codeHash: 'a'.repeat(64),
        phoneHash: 'b'.repeat(64),
        sendCount: 1,
        phone: '+2348012345678',
        code: '123456'
      }, {
        sendSms: async () => {
          throw new Error('SMS provider unavailable');
        }
      }),
      /SMS provider unavailable/
    );

    assert.equal(queries[0], 'SAVEPOINT delivery_code_issue');
    assert.match(queries[1], /^INSERT INTO delivery_verification_codes/);
    assert.ok(queries.includes('ROLLBACK TO SAVEPOINT delivery_code_issue'));
    assert.equal(queries[queries.length - 1], 'RELEASE SAVEPOINT delivery_code_issue');
    assert.equal(queries.some(query => query.startsWith('UPDATE delivery_verification_codes')), false);
  });

  it('marks a code as sent only after the SMS provider accepts it', async () => {
    const queries = [];
    const client = {
      async query(sql) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
      }
    };

    await persistAndSendDeliveryCode({
      client,
      deliveryId: 'delivery-1',
      codeHash: 'a'.repeat(64),
      phoneHash: 'b'.repeat(64),
      sendCount: 1,
      phone: '+2348012345678',
      code: '123456'
    }, {
      sendSms: async () => {}
    });

    assert.equal(queries[0], 'SAVEPOINT delivery_code_issue');
    assert.match(queries[1], /^INSERT INTO delivery_verification_codes/);
    assert.match(queries[2], /^UPDATE delivery_verification_codes SET sent_at = NOW\(\), last_sent_at = NOW\(\)/);
    assert.equal(queries[3], 'RELEASE SAVEPOINT delivery_code_issue');
  });
});
