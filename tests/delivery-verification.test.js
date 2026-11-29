import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDeliveryCode,
  decryptDeliveryCode,
  encryptDeliveryCode,
  getDeliveryCodeIssueState,
  hashDeliveryCode,
  hashRecipientPhone,
  normalizeRecipientPhone,
  persistDeliveryCode,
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

  it('encrypts codes so they can be retrieved only with the same delivery and key', () => {
    const encrypted = encryptDeliveryCode('delivery-1', '123456', 'test-secret');

    assert.equal(decryptDeliveryCode('delivery-1', encrypted, 'test-secret'), '123456');
    assert.throws(() => decryptDeliveryCode('delivery-2', encrypted, 'test-secret'));
    assert.throws(() => decryptDeliveryCode('delivery-1', encrypted, 'other-secret'));
  });

  it('limits code generations and allows recovery from a legacy failed send', () => {
    const now = Date.parse('2026-11-29T05:00:00.000Z');
    const withinHour = '2026-11-29T04:30:00.000Z';

    assert.deepEqual(
      getDeliveryCodeIssueState({
        send_count: 5,
        sent_at: withinHour,
        last_sent_at: withinHour,
        created_at: withinHour
      }, now),
      { cooldown: false, limitReached: true, nextSendCount: 6 }
    );
    assert.deepEqual(
      getDeliveryCodeIssueState({
        send_count: 5,
        sent_at: null,
        last_sent_at: null,
        created_at: withinHour
      }, now),
      { cooldown: false, limitReached: false, nextSendCount: 5 }
    );
  });

  it('rolls back code persistence on a database error', async () => {
    const queries = [];
    const client = {
      async query(sql) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
        if (queries.length === 3) throw new Error('database unavailable');
      }
    };

    await assert.rejects(
      persistDeliveryCode({
        client,
        deliveryId: 'delivery-1',
        codeHash: 'a'.repeat(64),
        phoneHash: 'b'.repeat(64),
        sendCount: 1,
        codeCiphertext: 'ciphertext',
        codeIv: 'iv',
        codeAuthTag: 'tag'
      }),
      /database unavailable/
    );

    assert.equal(queries[0], 'SAVEPOINT delivery_code_issue');
    assert.match(queries[1], /^INSERT INTO delivery_verification_codes/);
    assert.ok(queries.includes('ROLLBACK TO SAVEPOINT delivery_code_issue'));
    assert.equal(queries[queries.length - 1], 'RELEASE SAVEPOINT delivery_code_issue');
  });

  it('persists and activates an issued code without an SMS provider', async () => {
    const queries = [];
    const client = {
      async query(sql) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
      }
    };

    await persistDeliveryCode({
      client,
      deliveryId: 'delivery-1',
      codeHash: 'a'.repeat(64),
      phoneHash: 'b'.repeat(64),
      sendCount: 1,
      codeCiphertext: 'ciphertext',
      codeIv: 'iv',
      codeAuthTag: 'tag'
    });

    assert.equal(queries[0], 'SAVEPOINT delivery_code_issue');
    assert.match(queries[1], /^INSERT INTO delivery_verification_codes/);
    assert.match(queries[2], /^UPDATE delivery_verification_codes SET sent_at = NOW\(\), last_sent_at = NOW\(\)/);
    assert.equal(queries[3], 'RELEASE SAVEPOINT delivery_code_issue');
    assert.equal(queries.some(query => query.includes('Twilio') || query.includes('Messages.json')), false);
  });
});
