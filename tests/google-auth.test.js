import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyGoogleCredential } from '../server/google-auth.js';

test('Google ID tokens are verified for the configured audience and normalized', async () => {
  let verificationOptions;
  const identity = await verifyGoogleCredential(
    'signed-google-token',
    'google-client-id',
    {
      verifyIdToken: async options => {
        verificationOptions = options;
        return {
          getPayload: () => ({
            sub: 'google-user-1',
            email: 'Rider@Example.com',
            email_verified: true,
            name: 'Rider Example'
          })
        };
      }
    }
  );

  assert.deepEqual(verificationOptions, {
    idToken: 'signed-google-token',
    audience: 'google-client-id'
  });
  assert.deepEqual(identity, {
    email: 'rider@example.com',
    name: 'Rider Example'
  });
});

test('Google sign-in rejects unverified identities, bad tokens, and missing configuration', async () => {
  await assert.rejects(
    verifyGoogleCredential('token', 'client-id', {
      verifyIdToken: async () => ({
        getPayload: () => ({
          sub: 'google-user-1',
          email: 'unverified@example.com',
          email_verified: false
        })
      })
    }),
    error => error.status === 401 && /verified email/i.test(error.message)
  );

  await assert.rejects(
    verifyGoogleCredential('invalid-token', 'client-id', {
      verifyIdToken: async () => {
        throw new Error('Invalid signature');
      }
    }),
    error => error.status === 401 && /could not verify/i.test(error.message)
  );

  await assert.rejects(
    verifyGoogleCredential('token', ''),
    error => error.status === 503 && /not configured/i.test(error.message)
  );
});
