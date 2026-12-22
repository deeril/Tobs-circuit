import assert from 'node:assert/strict';
import test from 'node:test';
import { sendTermiiEmail } from '../server/termii-email.js';

test('Termii sends templated authentication email with server-side credentials', async () => {
  let requestUrl;
  let requestOptions;
  const result = await sendTermiiEmail({
    apiKey: 'server-only-key',
    baseUrl: 'https://v4.api.termii.com/',
    emailConfigurationId: 'email-config-1',
    templateId: 'auth-template-1',
    email: 'rider@example.com',
    subject: 'Your DropLag verification code',
    variables: {
      code: '12345678',
      purpose: 'password recovery',
      expiry_minutes: '15'
    },
    fetchImpl: async (url, options) => {
      requestUrl = url.toString();
      requestOptions = options;
      return new Response(JSON.stringify({ message_id: 'termii-email-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  assert.equal(requestUrl, 'https://v4.api.termii.com/api/templates/send-email');
  assert.equal(requestOptions.method, 'POST');
  assert.deepEqual(JSON.parse(requestOptions.body), {
    api_key: 'server-only-key',
    email_configuration_id: 'email-config-1',
    template_id: 'auth-template-1',
    email: 'rider@example.com',
    subject: 'Your DropLag verification code',
    variables: {
      code: '12345678',
      purpose: 'password recovery',
      expiry_minutes: '15'
    }
  });
  assert.deepEqual(result, { messageId: 'termii-email-1' });
});

test('Termii email configuration and input failures are explicit', async () => {
  await assert.rejects(
    sendTermiiEmail({ email: 'rider@example.com' }),
    error => error.status === 503 && /not fully configured/i.test(error.message)
  );
  await assert.rejects(
    sendTermiiEmail({
      apiKey: 'server-only-key',
      baseUrl: 'http://v4.api.termii.com',
      emailConfigurationId: 'email-config-1',
      templateId: 'auth-template-1',
      email: 'rider@example.com',
      subject: 'Verification code',
      variables: { code: '12345678' }
    }),
    /HTTPS URL/
  );
  await assert.rejects(
    sendTermiiEmail({
      apiKey: 'server-only-key',
      baseUrl: 'https://v4.api.termii.com',
      emailConfigurationId: 'email-config-1',
      templateId: 'auth-template-1',
      email: 'not-an-email',
      subject: 'Verification code',
      variables: { code: '12345678' }
    }),
    /recipient, subject, or template variables are invalid/
  );
});

test('Termii rejects unsuccessful or malformed email responses', async () => {
  await assert.rejects(
    sendTermiiEmail({
      apiKey: 'server-only-key',
      baseUrl: 'https://v4.api.termii.com',
      emailConfigurationId: 'email-config-1',
      templateId: 'auth-template-1',
      email: 'rider@example.com',
      subject: 'Verification code',
      variables: { code: '12345678' },
      fetchImpl: async () => new Response(JSON.stringify({ message: 'Rejected' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }),
    error => error.status === 503 && /could not accept/i.test(error.message)
  );
  await assert.rejects(
    sendTermiiEmail({
      apiKey: 'server-only-key',
      baseUrl: 'https://v4.api.termii.com',
      emailConfigurationId: 'email-config-1',
      templateId: 'auth-template-1',
      email: 'rider@example.com',
      subject: 'Verification code',
      variables: { code: '12345678' },
      fetchImpl: async () => new Response('not json', { status: 200 })
    }),
    error => error.status === 503 && /invalid email response/i.test(error.message)
  );
});
