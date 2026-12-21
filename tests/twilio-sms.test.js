import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  sendTwilioSms,
  twilioStatusCallbackUrl,
  validateTwilioSignature
} from '../server/twilio-sms.js';

test('Twilio sends normalized SMS with an optional status callback', async () => {
  let requestUrl;
  let requestOptions;
  const callbackUrl = twilioStatusCallbackUrl('https://example.com');
  const result = await sendTwilioSms({
    accountSid: 'AC123',
    authToken: 'auth-token',
    messagingServiceSid: 'MG123',
    statusCallbackUrl: callbackUrl,
    phone: '0801 234 5678',
    message: 'Your DropLag delivery code is 1234.',
    fetchImpl: async (url, options) => {
      requestUrl = url.toString();
      requestOptions = options;
      return new Response(JSON.stringify({ sid: 'SM123' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  assert.equal(
    requestUrl,
    'https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json'
  );
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers.Authorization, `Basic ${Buffer.from('AC123:auth-token').toString('base64')}`);
  assert.equal(requestOptions.body.get('To'), '+2348012345678');
  assert.equal(requestOptions.body.get('MessagingServiceSid'), 'MG123');
  assert.equal(requestOptions.body.get('StatusCallback'), 'https://example.com/api/webhooks/twilio/sms-status');
  assert.deepEqual(result, { messageId: 'SM123' });
});

test('Twilio SMS validates configuration and provider failures explicitly', async () => {
  await assert.rejects(
    sendTwilioSms({ phone: '+2348012345678', message: 'Test' }),
    error => error.status === 503 && /not fully configured/i.test(error.message)
  );
  await assert.rejects(
    sendTwilioSms({
      accountSid: 'AC123',
      authToken: 'auth-token',
      from: '+15551234567',
      phone: '+2348012345678',
      message: 'Test',
      fetchImpl: async () => new Response('{}', { status: 400 })
    }),
    error => error.status === 502 && /could not accept/i.test(error.message)
  );
});

test('Twilio callback signatures use the shared auth token', () => {
  const authToken = '12345';
  const url = 'https://example.com/api/webhooks/twilio/sms-status';
  const params = { MessageSid: 'SM123', MessageStatus: 'delivered' };
  const sortedValue = `${url}MessageSidSM123MessageStatusdelivered`;
  const signature = crypto.createHmac('sha1', authToken).update(sortedValue).digest('base64');
  assert.equal(validateTwilioSignature({ authToken, signature, url, params }), true);
});
