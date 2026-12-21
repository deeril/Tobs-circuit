import { OAuth2Client } from 'google-auth-library';

const googleOAuthClient = new OAuth2Client();

export async function verifyGoogleCredential(credential, clientId, oauthClient = googleOAuthClient) {
  const audience = String(clientId || '').trim();
  if (!audience) {
    const error = new Error('Google sign-in is not configured on the server.');
    error.status = 503;
    throw error;
  }

  const idToken = typeof credential === 'string' ? credential.trim() : '';
  if (!idToken || idToken.length > 8192) {
    const error = new Error('Google did not provide a valid sign-in token.');
    error.status = 400;
    throw error;
  }

  let ticket;
  try {
    ticket = await oauthClient.verifyIdToken({ idToken, audience });
  } catch {
    const error = new Error('Google could not verify this sign-in. Please try again.');
    error.status = 401;
    throw error;
  }

  const payload = ticket.getPayload();
  if (
    typeof payload?.sub !== 'string'
    || !payload.sub
    || typeof payload.email !== 'string'
    || payload.email_verified !== true
  ) {
    const error = new Error('Use a Google account with a verified email address.');
    error.status = 401;
    throw error;
  }

  return {
    email: payload.email.trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.trim() : ''
  };
}
