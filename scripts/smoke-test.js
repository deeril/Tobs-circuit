import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDirectory = await mkdtemp(join(tmpdir(), 'droplag-smoke-'));
const child = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: '0',
    NODE_ENV: 'test',
    DATA_DIRECTORY: dataDirectory,
    VERCEL: '',
    DATABASE_URL: '',
    POSTGRES_URL: '',
    POSTGRES_PRISMA_URL: ''
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverOutput = '';
child.stdout.on('data', chunk => {
  serverOutput += chunk.toString();
});
child.stderr.on('data', chunk => {
  const text = chunk.toString();
  serverOutput += text;
  process.stderr.write(text);
});

let baseUrl = '';
let cookie = '';
let failures = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`✓ ${label}`);
  } catch (error) {
    failures += 1;
    console.error(`✖ ${label}`);
    console.error(`  ${error.message}`);
  }
}

async function waitForServer() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const match = serverOutput.match(/listening on port (\d+)/);
    if (match) {
      baseUrl = `http://127.0.0.1:${match[1]}`;
      return;
    }
    if (child.exitCode !== null) {
      throw new Error(`The API exited before startup:\n${serverOutput}`);
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100));
  }
  throw new Error(`The API did not start in time:\n${serverOutput}`);
}

async function api(path, { method = 'GET', body, csrf } = {}) {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-CSRF-Token'] = csrf;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  for (const item of response.headers.getSetCookie?.() || []) {
    const pair = item.split(';')[0].trim();
    if (pair.startsWith('tobs_session=')) cookie = pair;
  }

  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

try {
  await waitForServer();

  const health = await api('/api/health');
  check('API health reports local JSON storage', () => {
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.storage, 'local-json');
  });

  const anonymousSession = await api('/api/auth/session');
  check('Anonymous session is rejected', () => {
    assert.equal(anonymousSession.status, 401);
  });

  const email = `smoke-${Date.now()}@example.com`;
  const registration = await api('/api/auth/register-admin', {
    method: 'POST',
    body: {
      name: 'Smoke Admin',
      orgName: 'Smoke Org',
      email,
      password: 'SmokePass12345'
    }
  });
  check('Admin registration creates a session', () => {
    assert.equal(registration.status, 201);
    assert.equal(registration.body.user.email, email);
    assert.equal(registration.body.user.role, 'ADMIN');
  });

  const session = await api('/api/auth/session');
  check('Session endpoint returns the signed-in admin', () => {
    assert.equal(session.status, 200);
    assert.equal(session.body.user.email, email);
  });

  const csrf = await api('/api/auth/csrf');
  check('CSRF token is issued', () => {
    assert.equal(csrf.status, 200);
    assert.match(csrf.body.csrfToken, /^[\w-]+$/);
  });

  const stops = await api('/api/stops');
  check('Protected route list is readable', () => {
    assert.equal(stops.status, 200);
    assert.ok(Array.isArray(stops.body.stops));
  });

  const diagnostics = await api('/api/diagnostics');
  check('Diagnostics endpoint hides secret values', () => {
    assert.equal(diagnostics.status, 200);
    const serialized = JSON.stringify(diagnostics.body);
    assert.ok(!serialized.includes('SMTP_PASSWORD'));
    assert.ok(!serialized.includes('TWILIO_API_SECRET'));
    assert.ok(!serialized.includes('DRIVER_PII_ENCRYPTION_KEY'));
    assert.equal(typeof diagnostics.body.integrations.databaseConnected, 'boolean');
  });

  const logout = await api('/api/auth/logout', {
    method: 'POST',
    csrf: csrf.body.csrfToken
  });
  check('Logout is accepted with a CSRF token', () => {
    assert.equal(logout.status, 200);
    assert.equal(logout.body.ok, true);
  });

  const sessionAfterLogout = await api('/api/auth/session');
  check('Session is cleared after logout', () => {
    assert.equal(sessionAfterLogout.status, 401);
  });

  console.log(failures ? `\n${failures} smoke check(s) failed.` : '\nAll smoke checks passed.');
} catch (error) {
  failures += 1;
  console.error('Smoke test could not complete.');
  console.error(error.message);
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise(resolveExit => child.once('exit', resolveExit));
  }
  await rm(dataDirectory, { recursive: true, force: true });
}

process.exitCode = failures ? 1 : 0;
