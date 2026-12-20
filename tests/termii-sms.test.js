import assert from 'node:assert/strict';
import test from 'node:test';
import { sendTermiiSms } from '../server/termii-sms.js';

test('Termii sends transactional SMS with normalized Nigerian number and server credentials', async () => {
  let requestUrl;
  let requestOptions;
  const result = await sendTermiiSms({
    apiKey: 'server-only-key',
    baseUrl: 'https://api.ng.termii.com',
    senderId: 'DropLag',
    phone: '0801 234 5678',
    message: 'Your DropLag delivery code is 1234.',
    fetchImpl: async (url, options) => {
      requestUrl = url.toString();
      requestOptions = options;
      return new Response(JSON.stringify({ message_id: 'termii-message-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  assert.equal(requestUrl, 'https://api.ng.termii.com/api/sms/send');
  assert.equal(requestOptions.method, 'POST');
  assert.deepEqual(JSON.parse(requestOptions.body), {
    api_key: 'server-only-key',
    to: '2348012345678',
    from: 'DropLag',
    sms: 'Your DropLag delivery code is 1234.',
    type: 'plain',
    channel: 'dnd'
  });
  assert.deepEqual(result, { messageId: 'termii-message-1' });
});

test('Termii configuration, recipient, and provider failures are explicit', async () => {
  await assert.rejects(
    sendTermiiSms({ phone: '+2348012345678', message: 'Test' }),
    error => error.status === 503 && /not fully configured/i.test(error.message)
  );
  await assert.rejects(
    sendTermiiSms({
      apiKey: 'server-only-key',
      baseUrl: 'http://api.ng.termii.com',
      senderId: 'DropLag',
      phone: '+2348012345678',
      message: 'Test'
    }),
    /HTTPS URL/
  );
  await assert.rejects(
    sendTermiiSms({
      apiKey: 'server-only-key',
      baseUrl: 'https://api.ng.termii.com',
      senderId: 'DropLag',
      phone: '+2348012345678',
      message: 'Test',
      fetchImpl: async () => new Response(JSON.stringify({ message: 'Rejected' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }),
    error => error.status === 503 && /could not accept/i.test(error.message)
  );
});
