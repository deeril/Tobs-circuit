import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer } from 'node:http';
import pg from 'pg';
import { sendNotification as sendWebPushNotification, setVapidDetails } from 'web-push';
import { Server } from 'socket.io';
import {
  cellsWithinRadius,
  isWithinSearchCells
} from './src/dispatch-geo.js';
import {
  getRoadRoute,
  getRoadRouteMatrix,
  resolvePhotonBaseUrl,
  searchGeoapify,
  searchPhoton
} from './server/dispatch-services.js';
import {
  businessDriverConversationId,
  resolveBusinessDriverConversation
} from './server/business-driver-conversations.js';
import { sequenceStopsByRoad } from './server/dispatch-route-sequencing.js';
import {
  distanceToActiveRiderRouteKm,
  isRiderWithinDispatchSearchRadius
} from './server/dispatch-route-proximity.js';
import {
  hasPendingOfferCapacity,
  isRiderOfferUnexpired,
  riderCanAcceptDeliveryRoute,
  riderCanCarryDeliveryRoute,
  riderCanReceiveDeliveryOffer
} from './server/dispatch-route-capacity.js';
import { AUTHORIZED_MAP_RIDERS_SQL } from './server/dispatch-map-query.js';
import { PUBLIC_MARKETPLACE_DRIVERS_SQL } from './server/dispatch-marketplace-query.js';
import { getHistoricalRiderLinkError } from './server/historical-rider-link.js';
import { getXirsysIceServers } from './server/webrtc-ice.js';
import {
  decryptDeliveryCode,
  encryptDeliveryCode,
  generateDeliveryCode,
  getDeliveryCodeLength,
  getDeliveryCodeIssueState,
  hashDeliveryCode,
  hashRecipientPhone,
  markDeliveryCodeSent,
  normalizeRecipientPhone,
  persistDeliveryCode,
  verifyDeliveryCode
} from './server/delivery-verification.js';
import { sendTermiiEmail } from './server/termii-email.js';
import { verifyGoogleCredential } from './server/google-auth.js';
import { uploadDeliveryProofToGoogleDrive } from './server/google-drive.js';
import { estimateDeliveryPrice, validatePricingRules } from './server/pricing.js';
import { assertPassengerTripTransition } from './server/passenger-trips.js';
import { getWebPushConfig, parseWebPushSubscription } from './server/web-push.js';
import {
  createRealtimeEventBus,
  DISCONNECT_REALTIME_ROOM_EVENT
} from './server/realtime-event-bus.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const port = process.env.PORT ? Number(process.env.PORT) : 3001;
const isProduction = process.env.NODE_ENV === 'production';
const dataDirectory = path.resolve(process.env.DATA_DIRECTORY || path.join(__dirname, 'data'));
const dataFile = path.join(dataDirectory, 'store.json');
const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
const usesDatabase = Boolean(process.env.VERCEL || databaseUrl || isProduction);
const databasePool = usesDatabase && databaseUrl
  ? new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
    statement_timeout: 10_000
  })
  : null;
const webPushConfig = getWebPushConfig(process.env);
if (webPushConfig.enabled) {
  setVapidDetails(
    webPushConfig.subject,
    webPushConfig.publicKey,
    webPushConfig.privateKey
  );
}
const sessionCookie = 'tobs_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const REMEMBERED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const superAdminEmail = 'ayodeletobs@gmail.com';
const DRIVER_TERMS_VERSION = 'tobs-driver-rider-terms-2026-11-16-v1';
const DRIVER_DATA_NOTICE_VERSION = 'tobs-driver-data-notice-2026-12-20-v2';
const sessions = new Map();
const rateLimits = new Map();
const frontendOrigin = process.env.FRONTEND_ORIGIN || 'https://deeril.github.io';
const frontendOrigins = [
  frontendOrigin,
  'https://deeril.github.io',
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
].filter(Boolean);
const io = new Server(httpServer, {
  path: process.env.VERCEL ? '/api/socket' : '/socket.io',
  cors: {
    origin: frontendOrigins,
    credentials: true,
    methods: ['GET', 'POST']
  }
});

io.use(async (socket, next) => {
  try {
    if (usesDatabase) await refreshDatabaseStore();
    const origin = socket.handshake.headers.origin;
    const forwardedProtocol = socket.handshake.headers['x-forwarded-proto']?.split(',')[0].trim();
    const requestProtocol = forwardedProtocol || (socket.request.socket.encrypted ? 'https' : 'http');
    const requestOrigin = `${requestProtocol}://${socket.handshake.headers.host}`;
    if (origin && !frontendOrigins.includes(origin) && origin !== requestOrigin) {
      next(new Error('This origin is not allowed to connect to live updates.'));
      return;
    }

    const cookie = socket.handshake.headers.cookie
      ?.split(';')
      .map(part => part.trim())
      .find(part => part.startsWith(`${sessionCookie}=`));
    const token = cookie ? decodeURIComponent(cookie.slice(sessionCookie.length + 1)) : '';
    const session = sessions.get(token);
    const user = session && session.expiresAt > Date.now()
      ? store.users.find(item => item.id === session.userId)
      : null;
    if (!user || !['ADMIN', 'DRIVER'].includes(user.role)
      || (user.role === 'DRIVER' && user.status !== 'ACTIVE')) {
      next(new Error('Sign in to receive live dispatch updates.'));
      return;
    }

    socket.data.userId = user.id;
    socket.data.userRole = user.role;
    socket.data.superAdminVerified = session.superAdminVerified === true;
    socket.data.isSuperAdmin = isSuperAdmin(user);
    socket.data.businessId = user.role === 'ADMIN' ? user.id : user.ownerAdminId;
    next();
  } catch (error) {
    console.error('Could not authenticate a realtime connection:', error);
    next(new Error('Live updates are temporarily unavailable.'));
  }
});

io.on('connection', socket => {
  void realtimeBus.start().catch(error => {
    console.error('Could not start realtime event delivery:', error);
    socket.disconnect(true);
  });
  socket.on('disconnect', () => realtimeBus.stopIfIdle());

  if (!socket.data.isSuperAdmin || socket.data.superAdminVerified) {
    socket.join(`user:${socket.data.userId}`);
  }
  if (socket.data.userRole === 'ADMIN') {
    socket.join(`business:${socket.data.userId}`);
  } else {
    socket.join(`driver:${socket.data.userId}`);
  }

  socket.on('dispatch:call:signal', async (payload, acknowledge = () => {}) => {
    const callId = typeof payload?.callId === 'string' ? payload.callId : '';
    const type = payload?.type;
    const data = payload?.data;
    const isDescription = ['offer', 'answer'].includes(type)
      && data && typeof data.sdp === 'string' && data.sdp.length <= 32_000
      && data.type === type;
    const isCandidate = type === 'ice'
      && data && typeof data.candidate === 'string' && data.candidate.length <= 4_096
      && (data.sdpMid == null || (typeof data.sdpMid === 'string' && data.sdpMid.length <= 64))
      && (data.sdpMLineIndex == null || Number.isInteger(data.sdpMLineIndex));
    if (!databasePool || !/^[0-9a-f-]{36}$/i.test(callId) || (!isDescription && !isCandidate)
      || (socket.data.isSuperAdmin && !socket.data.superAdminVerified)) {
      acknowledge({ ok: false, error: 'Invalid call signal.' });
      return;
    }

    try {
      const { rows } = await databasePool.query(`
        SELECT caller_id, recipient_id
        FROM dispatch_calls
        WHERE call_id = $1 AND status = 'ACCEPTED'
          AND $2 IN (caller_id, recipient_id)
      `, [callId, socket.data.userId]);
      if (!rows.length) {
        acknowledge({ ok: false, error: 'This call is not available to your account.' });
        return;
      }
      const peerId = rows[0].caller_id === socket.data.userId
        ? rows[0].recipient_id
        : rows[0].caller_id;
      const signalData = isDescription
        ? { type: data.type, sdp: data.sdp }
        : {
          candidate: data.candidate,
          ...(typeof data.sdpMid === 'string' ? { sdpMid: data.sdpMid } : {}),
          ...(Number.isInteger(data.sdpMLineIndex) ? { sdpMLineIndex: data.sdpMLineIndex } : {}),
          ...(typeof data.usernameFragment === 'string' ? { usernameFragment: data.usernameFragment.slice(0, 256) } : {})
        };
      await emitRealtimeEvent(`user:${peerId}`, 'dispatch:call:signal', {
        callId,
        type,
        data: signalData,
        senderId: socket.data.userId
      });
      acknowledge({ ok: true });
    } catch (error) {
      console.error('Could not relay an authorized call signal:', error);
      acknowledge({ ok: false, error: 'Call signaling is temporarily unavailable.' });
    }
  });
});

if (!usesDatabase) fs.mkdirSync(dataDirectory, { recursive: true });

let databaseSetupPromise;
let databaseRequestClient = null;
let databaseStoreDirty = false;
const realtimeBus = createRealtimeEventBus({
  io,
  pool: databasePool,
  enabled: Boolean(process.env.VERCEL)
});

function emitRealtimeEvent(room, event, payload, client = databaseRequestClient || databasePool) {
  return realtimeBus.publish(room, event, payload, client);
}

function notifyRealtimeRoom(room, event, payload, client) {
  emitRealtimeEvent(room, event, payload, client).catch(error => {
    console.error(`Could not publish realtime event "${event}" to "${room}":`, error);
  });
}

async function sendMessageBrowserPush(recipientId, message) {
  await sendBrowserPush(recipientId, {
    type: 'NEW_MESSAGE',
    title: 'New message',
    body: 'Open DropLag to view your message.',
    tag: `message-${message.message_id || message.client_message_id || crypto.randomUUID()}`
  });
}

async function sendBrowserPush(
  recipientId,
  notification,
  client = databaseRequestClient || databasePool
) {
  if (!webPushConfig.enabled || !client) return;
  try {
    const { rows } = await client.query(`
      SELECT endpoint, p256dh, auth
      FROM web_push_subscriptions
      WHERE user_id = $1
    `, [recipientId]);
    const payload = JSON.stringify({
      title: notification.title,
      body: notification.body,
      tag: notification.tag,
      url: notification.url || './'
    });
    await Promise.all(rows.map(async subscription => {
      try {
        await sendWebPushNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        }, payload, {
          TTL: notification.type === 'INCOMING_CALL' ? 60 : 300,
          urgency: notification.type === 'INCOMING_CALL' ? 'high' : 'normal'
        });
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) {
          await client.query(
            'DELETE FROM web_push_subscriptions WHERE user_id = $1 AND endpoint = $2',
            [recipientId, subscription.endpoint]
          );
          return;
        }
        console.error(`Could not send a browser push notification to ${recipientId}:`, error);
      }
    }));
  } catch (error) {
    console.error(`Could not load browser push subscriptions for ${recipientId}:`, error);
  }
}

function disconnectRealtimeRoom(room) {
  if (process.env.VERCEL) {
    notifyRealtimeRoom(room, DISCONNECT_REALTIME_ROOM_EVENT, {});
    return;
  }
  io.in(room).disconnectSockets(true);
}

function readStore() {
  if (!fs.existsSync(dataFile)) return {
    users: [], driverApplications: [], invitations: [], passwordResets: [], stops: [], sessions: [],
    supportThreads: [], superAdminChallenges: [], deliveryOffers: [], deliveryAssignments: []
  };
  const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  return {
    users: Array.isArray(parsed.users) ? parsed.users : [],
    driverApplications: Array.isArray(parsed.driverApplications) ? parsed.driverApplications : [],
    invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
    passwordResets: Array.isArray(parsed.passwordResets) ? parsed.passwordResets : [],
    stops: Array.isArray(parsed.stops) ? parsed.stops : [],
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
    supportThreads: Array.isArray(parsed.supportThreads) ? parsed.supportThreads : [],
    superAdminChallenges: Array.isArray(parsed.superAdminChallenges) ? parsed.superAdminChallenges : [],
    deliveryOffers: Array.isArray(parsed.deliveryOffers) ? parsed.deliveryOffers : [],
    deliveryAssignments: Array.isArray(parsed.deliveryAssignments) ? parsed.deliveryAssignments : [],
    dispatchNotifications: Array.isArray(parsed.dispatchNotifications) ? parsed.dispatchNotifications : []
  };
}

let store = readStore();

function writeStore() {
  if (usesDatabase) {
    if (!databaseRequestClient) throw new Error('Persistent database writes must run inside an API request.');
    databaseStoreDirty = true;
    return;
  }
  const temporaryFile = `${dataFile}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(temporaryFile, dataFile);
}

function restoreStoredSessions() {
  sessions.clear();
  for (const session of store.sessions) {
    if (session.expiresAt > Date.now()) sessions.set(session.token, {
      userId: session.userId,
      expiresAt: session.expiresAt,
      superAdminVerified: session.superAdminVerified === true,
      csrfToken: session.csrfToken || ''
    });
  }
  store.sessions = store.sessions.filter(session => session.expiresAt > Date.now());
}

async function ensureDatabaseTable() {
  if (!databasePool) throw new Error('Set DATABASE_URL in the production environment to connect a persistent PostgreSQL database.');
  if (!databaseSetupPromise) {
    databaseSetupPromise = databasePool.query(`
      CREATE TABLE IF NOT EXISTS tobs_app_state (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        state JSONB NOT NULL
      )
    `).then(() => databasePool.query(`
      INSERT INTO tobs_app_state (id, state)
      VALUES (1, '{"users":[],"driverApplications":[],"invitations":[],"passwordResets":[],"stops":[],"sessions":[],"deliveryOffers":[]}'::jsonb)
      ON CONFLICT (id) DO NOTHING
    `)).then(() => databasePool.query(`
      CREATE TABLE IF NOT EXISTS tobs_delivery_assignments (
        delivery_id TEXT PRIMARY KEY,
        offer_id TEXT NOT NULL,
        owner_admin_id TEXT NOT NULL,
        rider_id TEXT NOT NULL,
        accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)).then(() => databasePool.query(`
      CREATE TABLE IF NOT EXISTS tobs_driver_applications (
        driver_id TEXT PRIMARY KEY,
        encrypted_payload TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        reviewed_at TIMESTAMPTZ,
        reviewed_by TEXT
      )
    `)).then(() => databasePool.query(`
      CREATE TABLE IF NOT EXISTS superadmin_driver_messages (
        message_id UUID PRIMARY KEY,
        driver_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        client_message_id UUID NOT NULL,
        body TEXT NOT NULL CHECK (char_length(body) <= 2000),
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (sender_id, client_message_id)
      )
    `)).then(() => databasePool.query(`
      CREATE INDEX IF NOT EXISTS superadmin_driver_messages_conversation_idx
      ON superadmin_driver_messages (driver_id, sent_at, message_id)
    `)).then(() => databasePool.query(`
      CREATE TABLE IF NOT EXISTS business_driver_messages (
        message_id UUID PRIMARY KEY,
        business_id TEXT NOT NULL,
        driver_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        client_message_id UUID NOT NULL,
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (business_id <> driver_id),
        CHECK (sender_id IN (business_id, driver_id)),
        UNIQUE (sender_id, client_message_id)
      )
    `)).then(() => databasePool.query(`
      CREATE INDEX IF NOT EXISTS business_driver_messages_conversation_idx
      ON business_driver_messages (business_id, driver_id, sent_at, message_id)
    `)).then(() => databasePool.query(`
      CREATE TABLE IF NOT EXISTS tobs_realtime_events (
        event_id BIGSERIAL PRIMARY KEY,
        room TEXT NOT NULL,
        event_name TEXT NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)).then(() => databasePool.query(`
      CREATE INDEX IF NOT EXISTS tobs_realtime_events_created_at_idx
      ON tobs_realtime_events (created_at)
    `))
    .catch(error => {
      databaseSetupPromise = null;
      throw error;
    });
  }
  await databaseSetupPromise;
}

async function loadDatabaseStore(client, { lock = true } = {}) {
  await client.query('BEGIN');
  const { rows } = await client.query(
    `SELECT state FROM tobs_app_state WHERE id = 1${lock ? ' FOR UPDATE' : ''}`
  );
  const state = rows[0]?.state;
  if (!state || typeof state !== 'object') throw new Error('The persistent application data is invalid.');
  store = {
    users: Array.isArray(state.users) ? state.users : [],
    driverApplications: Array.isArray(state.driverApplications) ? state.driverApplications : [],
    invitations: Array.isArray(state.invitations) ? state.invitations : [],
    passwordResets: Array.isArray(state.passwordResets) ? state.passwordResets : [],
    stops: Array.isArray(state.stops) ? state.stops : [],
    sessions: Array.isArray(state.sessions) ? state.sessions : [],
    supportThreads: Array.isArray(state.supportThreads) ? state.supportThreads : [],
    superAdminChallenges: Array.isArray(state.superAdminChallenges) ? state.superAdminChallenges : [],
    deliveryOffers: Array.isArray(state.deliveryOffers) ? state.deliveryOffers : [],
    deliveryAssignments: Array.isArray(state.deliveryAssignments) ? state.deliveryAssignments : []
  };
  restoreStoredSessions();
}

async function refreshDatabaseStore() {
  await ensureDatabaseTable();
  const client = await databasePool.connect();
  try {
    await loadDatabaseStore(client, { lock: false });
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Could not roll back realtime session lookup:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

function persistentApiState(request, response, next) {
  if (!usesDatabase) return next();
  if (!databasePool) {
    return response.status(503).json({ error: 'The production database connection is missing. Set DATABASE_URL to a persistent PostgreSQL connection string in the service environment.' });
  }

  ensureDatabaseTable()
    .then(() => databasePool.connect())
    .then(async client => {
      try {
        const readOnlyRequest = request.method === 'GET' && request.path !== '/auth/csrf';
        await loadDatabaseStore(client, { lock: !readOnlyRequest });
        const dispatchSchema = await client.query(`
          SELECT to_regclass('public.dispatch_deliveries') IS NOT NULL
            AND to_regclass('public.dispatch_offers') IS NOT NULL
            AND to_regclass('public.delivery_assignments') IS NOT NULL
            AND to_regclass('public.delivery_batch_offers') IS NOT NULL
            AND to_regclass('public.delivery_messages') IS NOT NULL
            AND to_regclass('public.platform_pricing_rules') IS NOT NULL AS ready,
                to_regclass('public.dispatch_deliveries') IS NOT NULL
              AND to_regclass('public.delivery_assignments') IS NOT NULL
              AND to_regclass('public.delivery_messages') IS NOT NULL
              AND to_regclass('public.dispatch_notifications') IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'delivery_messages'
                  AND column_name = 'client_message_id'
              ) AS messaging_ready,

              to_regclass('public.dispatch_calls') IS NOT NULL AS calls_ready,
              to_regclass('public.delivery_verification_codes') IS NOT NULL AS delivery_verification_ready,
              (
                SELECT COUNT(*) = 3
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'delivery_verification_codes'
                  AND column_name IN ('code_ciphertext', 'code_iv', 'code_auth_tag')
              ) AS delivery_code_encryption_ready,
              to_regclass('public.superadmin_driver_messages') IS NOT NULL AS driver_messages_ready,
              to_regclass('public.business_driver_messages') IS NOT NULL AS business_driver_messages_ready,
              to_regclass('public.passenger_trips') IS NOT NULL
                AND to_regclass('public.passenger_trip_events') IS NOT NULL
                AND to_regclass('public.passenger_ride_pricing_rules') IS NOT NULL
                AS passenger_trip_schema_ready,
              to_regclass('public.web_push_subscriptions') IS NOT NULL AS web_push_ready
        `);
        request.dispatchSchemaReady = dispatchSchema.rows[0]?.ready === true;
        request.deliveryMessagingReady = dispatchSchema.rows[0]?.messaging_ready === true;
        request.dispatchCallsReady = dispatchSchema.rows[0]?.calls_ready === true;
        request.deliveryVerificationReady = dispatchSchema.rows[0]?.delivery_verification_ready === true;
        request.deliveryCodeEncryptionReady = dispatchSchema.rows[0]?.delivery_code_encryption_ready === true;
        request.driverMessagesReady = dispatchSchema.rows[0]?.driver_messages_ready === true;
        request.businessDriverMessagesReady = dispatchSchema.rows[0]?.business_driver_messages_ready === true;
        request.passengerTripSchemaReady = dispatchSchema.rows[0]?.passenger_trip_schema_ready === true;
        request.webPushReady = dispatchSchema.rows[0]?.web_push_ready === true;
        databaseRequestClient = client;
        databaseStoreDirty = false;
        let responseEnding = false;
        const endResponse = response.end.bind(response);
        response.end = (...args) => {
          if (responseEnding) return response;
          responseEnding = true;
          (async () => {
            try {
              if (databaseStoreDirty) {
                await client.query('UPDATE tobs_app_state SET state = $1::jsonb WHERE id = 1', [JSON.stringify(store)]);
              }
              await client.query('COMMIT');
            } catch (error) {
              console.error('Could not commit application data:', error);
              try {
                await client.query('ROLLBACK');
              } catch (rollbackError) {
                console.error('Could not roll back application data transaction:', rollbackError);
              }
              response.statusCode = 503;
              response.removeHeader('Content-Length');
              response.removeHeader('ETag');
              response.setHeader('Content-Type', 'application/json; charset=utf-8');
              endResponse(JSON.stringify({ error: 'The account database is temporarily unavailable. Please try again.' }));
              return;
            } finally {
              databaseRequestClient = null;
              databaseStoreDirty = false;
              client.release();
            }
            endResponse(...args);
          })();
          return response;
        };
        next();
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('Could not roll back application data transaction:', rollbackError);
        }
        client.release();
        console.error('Could not load application data:', error);
        response.status(503).json({ error: 'The account database could not be reached. Check the PostgreSQL connection settings and try again.' });
      }
    })
    .catch(error => {
      console.error('Could not connect to the account database:', error);
      response.status(503).json({ error: 'The account database could not be reached. Check the PostgreSQL connection settings and try again.' });
    });
}

function publicUser(user) {
  const {
    passwordHash: _passwordHash,
    passwordSalt: _passwordSalt,
    driverApplication: _driverApplication,
    ...safeUser
  } = user;
  return safeUser;
}

function publicUserForViewer(user, viewer) {
  const safeUser = publicUser(user);
  if (user.id === viewer.id) return safeUser;
  if (viewer.role === 'ADMIN' && user.role === 'DRIVER' && user.ownerAdminId !== viewer.id) {
    delete safeUser.email;
  }

  const hasActiveDelivery = viewer.role === 'ADMIN'
    && user.role === 'DRIVER'
    && store.stops.some(stop =>
      stop.ownerAdminId === viewer.id
      && stop.assignedDriverId === user.id
      && ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION']
        .includes(stop.dispatchStatus)
    );
  if (!hasActiveDelivery) {
    delete safeUser.phone;
    delete safeUser.lat;
    delete safeUser.lng;
    delete safeUser.speed;
    delete safeUser.locationUpdatedAt;
    safeUser.isTracking = false;
  }
  return safeUser;
}

function passwordHash(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { passwordSalt: salt, passwordHash: hash };
}

function driverApplicationEncryptionKey() {
  const key = process.env.DRIVER_PII_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(key)) {
    const error = new Error('Driver identity document encryption is not configured.');
    error.status = 503;
    throw error;
  }
  return Buffer.from(key, 'hex');
}

function encryptDriverApplication(application) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', driverApplicationEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(application), 'utf8'),
    cipher.final()
  ]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

function decryptDriverApplication(encryptedPayload) {
  const [encodedIv, encodedTag, encodedData] = String(encryptedPayload || '').split('.');
  if (!encodedIv || !encodedTag || !encodedData) throw new Error('Stored driver application data is invalid.');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    driverApplicationEncryptionKey(),
    Buffer.from(encodedIv, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(encodedData, 'base64url')),
    decipher.final()
  ]).toString('utf8'));
}

export function validateDriverApplication(application, vehicleType) {
  const issues = [];
  const isImage = value => {
    if (typeof value !== 'string') return false;
    const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/);
    if (!match) return false;
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 1_500_000) return false;
    if (match[1] === 'jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (match[1] === 'png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    return bytes.toString('ascii', 0, 4) === 'RIFF'
      && bytes.toString('ascii', 8, 12) === 'WEBP';
  };
  const validIdentityNumber = (type, value) => {
    const number = cleanText(value, 64).replace(/\s/g, '').toUpperCase();
    if (type === 'NIN') return /^\d{11}$/.test(number);
    if (type === 'PASSPORT') return /^[A-Z0-9]{5,20}$/.test(number);
    return false;
  };
  const validPhone = value => /^\+?[0-9\s()-]{7,24}$/.test(cleanText(value, 40));
  if (!application || typeof application !== 'object' || Array.isArray(application)) {
    return 'Provide the required driver profile details.';
  }
  if (!cleanText(application.fullName, 100)) issues.push('full legal name');
  if (!validIdentityNumber(application.identityType, application.identityNumber)) {
    issues.push('valid NIN (11 digits) or passport number');
  }
  if (!cleanText(application.motherName, 100)) issues.push("mother's full name");
  if (!cleanText(application.fatherName, 100)) issues.push("father's full name");
  if (!validPhone(application.phone)) issues.push('valid phone number');
  if (!cleanText(application.nextOfKinName, 100)) issues.push('next of kin full name');
  if (!validPhone(application.nextOfKinPhone)) issues.push('valid next of kin phone number');
  if (!validIdentityNumber(application.nextOfKinIdentityType, application.nextOfKinIdentityNumber)) {
    issues.push('valid next of kin NIN (11 digits) or passport number');
  }
  if (!cleanText(application.residentialAddress, 250)) issues.push('residential address');
  if (!cleanText(application.zone, 100)) issues.push('operating area or zone');
  if (!['CAR', 'MOTORCYCLE', 'BICYCLE'].includes(vehicleType)) issues.push('vehicle type');
  if (['CAR', 'MOTORCYCLE'].includes(vehicleType) && !cleanText(application.vehicle, 100)) {
    issues.push('vehicle registration or plate number');
  }
  if (['CAR', 'MOTORCYCLE'].includes(vehicleType) && !cleanText(application.driverLicenseNumber, 64)) {
    issues.push('driver licence number');
  }
  if (vehicleType === 'CAR'
    && (!cleanText(application.vehicleMake, 80)
      || !cleanText(application.vehicleModel, 80)
      || !cleanText(application.vehicleYear, 4)
      || !cleanText(application.vehicleRegistration, 64))) {
    issues.push('car make, model, year, and registration details');
  }
  if (application.nextOfKinConsent !== true) issues.push('next-of-kin consent');
  if (application.dataNoticeAccepted !== true
    || application.termsAccepted !== true
    || application.termsVersion !== DRIVER_TERMS_VERSION
    || application.dataNoticeVersion !== DRIVER_DATA_NOTICE_VERSION) {
    issues.push('agree to both current onboarding documents');
  }
  if (!isImage(application.driverPhoto)) issues.push('valid driver photo (JPEG, PNG, or WebP under 1.5 MB)');
  if (!isImage(application.nextOfKinPhoto)) issues.push('valid next-of-kin photo (JPEG, PNG, or WebP under 1.5 MB)');
  return issues.length ? `Complete or correct: ${issues.join('; ')}.` : '';
}

async function loadEncryptedDriverApplication(driverId) {
  if (databaseRequestClient) {
    const { rows } = await databaseRequestClient.query(
      'SELECT encrypted_payload FROM tobs_driver_applications WHERE driver_id = $1',
      [driverId]
    );
    return rows[0]?.encrypted_payload || null;
  }
  return store.driverApplications.find(application => application.driverId === driverId)?.encryptedPayload || null;
}

async function saveEncryptedDriverApplication(driverId, application) {
  const encryptedPayload = encryptDriverApplication(application);
  if (databaseRequestClient) {
    await databaseRequestClient.query(`
      INSERT INTO tobs_driver_applications (driver_id, encrypted_payload)
      VALUES ($1, $2)
      ON CONFLICT (driver_id)
      DO UPDATE SET encrypted_payload = EXCLUDED.encrypted_payload, updated_at = NOW()
    `, [driverId, encryptedPayload]);
  } else {
    const existing = store.driverApplications.find(item => item.driverId === driverId);
    if (existing) existing.encryptedPayload = encryptedPayload;
    else store.driverApplications.push({ driverId, encryptedPayload });
  }
  return encryptedPayload;
}

function verifyPassword(password, user) {
  const expected = Buffer.from(user.passwordHash, 'hex');
  const actual = Buffer.from(passwordHash(password, user.passwordSalt).passwordHash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function setSessionCookie(response, token, remember = true) {
  response.cookie(sessionCookie, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: frontendOrigin && isProduction ? 'none' : 'strict',
    path: '/',
    ...(remember ? { maxAge: getSessionLifetimeMs(true) } : {})
  });
}

function getSessionLifetimeMs(remember) {
  return remember ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
}

function sessionUser(request) {
  const token = request.cookies?.[sessionCookie];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  const user = store.users.find(item => item.id === session.userId);
  if (!user || (user.role === 'DRIVER' && user.status !== 'ACTIVE')) return null;
  return publicUser(user);
}

function safeEqualText(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  return crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function isAllowedBrowserOrigin(request) {
  const origin = request.get('origin');
  const referer = request.get('referer');
  let sourceOrigin = origin;
  if (!sourceOrigin && referer) {
    try {
      sourceOrigin = new URL(referer).origin;
    } catch {
      return false;
    }
  }
  if (!sourceOrigin) return true;

  const allowedOrigins = new Set([
    frontendOrigin,
    'https://deeril.github.io',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : ''
  ].filter(Boolean));
  if (request.get('host')) {
    const protocol = request.get('x-forwarded-proto')?.split(',')[0].trim() || request.protocol;
    allowedOrigins.add(`${protocol}://${request.get('host')}`);
  }
  if (allowedOrigins.has(sourceOrigin)) return true;
  if (!isProduction) {
    try {
      const { hostname, protocol } = new URL(sourceOrigin);
      return ['http:', 'https:'].includes(protocol)
        && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
    } catch {
      return false;
    }
  }
  return false;
}

function csrfProtection(request, response, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next();
  if (!isAllowedBrowserOrigin(request)) {
    return response.status(403).json({ error: 'This request origin is not allowed.' });
  }
  const user = sessionUser(request);
  if (!user) return next();
  const token = request.get('x-csrf-token');
  const session = sessions.get(request.cookies?.[sessionCookie]);
  if (!session?.csrfToken || !safeEqualText(token, session.csrfToken)) {
    return response.status(403).json({ error: 'Your security token is missing or expired. Refresh the page and try again.' });
  }
  return next();
}

function requirePassenger(request, response, next) {
  const user = sessionUser(request);
  if (!user) return response.status(401).json({ error: 'Please sign in to continue.' });
  if (user.role !== 'PASSENGER') {
    return response.status(403).json({ error: 'Only passenger accounts can access ride booking.' });
  }
  request.user = user;
  return next();
}

function requireUser(request, response, next) {
  const user = sessionUser(request);
  if (!user) return response.status(401).json({ error: 'Please sign in to continue.' });
  if (user.role === 'PASSENGER') {
    return response.status(403).json({ error: 'Passenger accounts cannot access dispatch operations.' });
  }
  if (user.role === 'DRIVER' && user.status !== 'ACTIVE') {
    return response.status(403).json({ error: 'Your driver account is awaiting approval or is no longer active.' });
  }
  request.user = user;
  return next();
}

function requireAdmin(request, response, next) {
  if (request.user?.role !== 'ADMIN') {
    return response.status(403).json({ error: 'Only a dispatcher admin can perform this action.' });
  }
  return next();
}

function requireSupportAccess(request, response, next) {
  if (!request.user || !['ADMIN', 'DRIVER', 'CUSTOMER_CARE'].includes(request.user.role)) {
    return response.status(403).json({ error: 'This account is not authorized to access support.' });
  }
  return next();
}

function requireCustomerCare(request, response, next) {
  if (request.user?.role !== 'CUSTOMER_CARE') {
    return response.status(403).json({ error: 'Only Customer Care accounts can reply to support cases.' });
  }
  return next();
}

function isSuperAdmin(user) {
  return user?.role === 'ADMIN' && user.email?.trim().toLowerCase() === superAdminEmail;
}

function requireSuperAdmin(request, response, next) {
  if (!isSuperAdmin(request.user)) {
    return response.status(403).json({ error: 'This account is not authorized to access platform administration.' });
  }
  const session = sessions.get(request.cookies?.[sessionCookie]);
  if (!session?.superAdminVerified) {
    return response.status(401).json({ error: 'Owner email verification is required. Sign in again to request a code.' });
  }
  return next();
}

function rateLimit({ windowMs = 15 * 60 * 1000, limit = 30 } = {}) {
  return (request, response, next) => {
    const key = `${request.ip}:${request.path}`;
    const now = Date.now();
    const entry = rateLimits.get(key);
    if (!entry || entry.resetAt <= now) {
      rateLimits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > limit) {
      return response.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    return next();
  };
}

function validEmail(value) {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function classifySupportIssue(message) {
  const normalized = message.toLowerCase();
  if (/(bank|account|identity|passport|documents|private|invoice|payment|sensitive|customer data|address|phone number|otp|pin)/i.test(normalized)) {
    return 'SENSITIVE';
  }
  if (/(login|log in|sign in|password|forgot password|reset password|locked out|access)/i.test(normalized)) {
    return 'LOGIN';
  }
  if (/(track|tracking|location|where is|live location|driver location|route status)/i.test(normalized)) {
    return 'TRACKING';
  }
  if (/(route|delivery|stop|late|missed|order|address)/i.test(normalized)) {
    return 'DELIVERY';
  }
  return 'GENERAL';
}

function buildSupportBotReply(message) {
  const issueType = classifySupportIssue(message);

  if (issueType === 'LOGIN') {
    return {
      text: 'Your sign-in issue is usually solved by resetting your password from the login screen. If you still cannot access your account, reply with the email address on the account and a Customer Care agent will take over.',
      escalated: false
    };
  }

  if (issueType === 'TRACKING') {
    return {
      text: 'Check the live route list and map in the app first. If a driver is not sharing their location, ask them to enable live location sharing from their app screen. If the issue continues, I will escalate this to Customer Care.',
      escalated: false
    };
  }

  if (issueType === 'DELIVERY') {
    return {
      text: 'Please confirm the stop name or delivery address in your message so we can review the route. If this is a late delivery, missed stop, or wrong stop assignment, I have opened a case for Customer Care to review.',
      escalated: true
    };
  }

  if (issueType === 'SENSITIVE') {
    return {
      text: 'This looks like a private account or customer data issue, so I have escalated it to Customer Care immediately. Do not share passwords, OTP codes, or sensitive delivery details in the chat.',
      escalated: true
    };
  }

  return {
    text: 'I have logged this issue and a Customer Care agent will review it. Please add the exact stop, route, email, or account detail so the team can resolve it quickly.',
    escalated: true
  };
}

function cleanText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function deliveryVerificationSecret() {
  const secret = process.env.DRIVER_PII_ENCRYPTION_KEY;
  if (secret) return secret;
  if (isProduction) throw new Error('Delivery verification is not configured on the server.');
  return 'local-delivery-verification-secret';
}

function termiiEmailConfiguration(templateId) {
  return {
    apiKey: process.env.TERMII_API_KEY || '',
    baseUrl: process.env.TERMII_BASE_URL || '',
    emailConfigurationId: process.env.TERMII_EMAIL_CONFIGURATION_ID || '',
    templateId: templateId || ''
  };
}

function termiiEmailConfigured(templateId) {
  const configuration = termiiEmailConfiguration(templateId);
  return Boolean(
    configuration.apiKey &&
    configuration.baseUrl &&
    configuration.emailConfigurationId &&
    configuration.templateId
  );
}

async function sendTermiiAuthCodeEmail({ email, code, purpose, expiresInMinutes }) {
  return sendTermiiEmail({
    ...termiiEmailConfiguration(process.env.TERMII_AUTH_EMAIL_TEMPLATE_ID),
    email,
    subject: 'Your DropLag verification code',
    variables: {
      code,
      purpose,
      expiry_minutes: String(expiresInMinutes)
    }
  });
}

async function sendTermiiInvitationEmail({ email, organization, applicationUrl }) {
  return sendTermiiEmail({
    ...termiiEmailConfiguration(process.env.TERMII_INVITATION_EMAIL_TEMPLATE_ID),
    email,
    subject: `Apply to drive with ${organization}`,
    variables: {
      organization,
      application_url: applicationUrl,
      recipient_email: email
    }
  });
}

function validCoordinates(lat, lng) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90
    && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function pricingQuoteSecret() {
  const configured = process.env.PRICING_QUOTE_SECRET || databaseUrl;
  if (configured) return configured;
  if (isProduction) throw new Error('Pricing quote signing is not configured.');
  return 'local-development-pricing-quote-key';
}

function signPricingQuote(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', pricingQuoteSecret()).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyPricingQuote(token, ownerId, ownerField = 'businessId') {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [encoded, signature, ...rest] = token.split('.');
  if (!encoded || !signature || rest.length) return null;
  let expected;
  try {
    expected = crypto.createHmac('sha256', pricingQuoteSecret()).update(encoded).digest('base64url');
  } catch (error) {
    console.error('Pricing quote signature is not configured:', error.message);
    return null;
  }
  if (!safeEqualText(signature, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload[ownerField] !== ownerId || !Number.isFinite(payload.expiresAt)
      || payload.expiresAt <= Date.now() || !Number.isFinite(payload.price)
      || !Number.isFinite(payload.distanceKm) || !Number.isFinite(payload.durationMinutes)
      || !Number.isInteger(payload.ruleVersion)) return null;
    return payload;
  } catch {
    return null;
  }
}

export { getSessionLifetimeMs, signPricingQuote, verifyPricingQuote };

function distanceInKilometers(from, to) {
  const radians = value => value * (Math.PI / 180);
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const arc = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat))
    * Math.sin(longitudeDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function dispatchStatusFromStop(stop) {
  const statuses = new Set([
    'UNASSIGNED', 'FINDING_RIDER', 'RIDER_ASSIGNED', 'RIDER_ACCEPTED',
    'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION',
    'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
  ]);
  if (statuses.has(stop.dispatchStatus)) return stop.dispatchStatus;
  if (stop.status === 'DELIVERED') return 'DELIVERED';
  return stop.assignedDriverId ? 'RIDER_ASSIGNED' : 'UNASSIGNED';
}

const TERMINAL_DELIVERY_STATUSES = new Set([
  'DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
]);
const PICKUP_RADIUS_OPTIONS_KM = new Set([3, 5, 7, 10]);

function normalizedPickupRadius(value, fallback = 7) {
  const radius = Number(value);
  return PICKUP_RADIUS_OPTIONS_KM.has(radius) ? radius : fallback;
}

async function getBusinessPickupRadiusKm(businessId, request) {
  if (!request.dispatchSchemaReady) {
    const business = store.users.find(user => user.id === businessId);
    return normalizedPickupRadius(business?.pickupRadiusKm);
  }
  const { rows } = await databaseRequestClient.query(`
    SELECT pickup_radius_km
    FROM dispatch_business_batch_preferences
    WHERE business_id = $1
  `, [businessId]);
  return normalizedPickupRadius(rows[0]?.pickup_radius_km);
}

function getActiveStoreDeliveriesForRider(riderId) {
  return store.stops.filter(stop =>
    stop.assignedDriverId === riderId
    && !TERMINAL_DELIVERY_STATUSES.has(
      String(dispatchStatusFromStop(stop) || stop.status || '').toUpperCase()
    )
  );
}

function riderCanAcceptStoreDeliveries(rider, incomingStops) {
  const activeStops = getActiveStoreDeliveriesForRider(rider.id);
  return riderCanAcceptDeliveryRoute(rider, activeStops, incomingStops);
}

function riderCanReceiveStoreDeliveries(rider, incomingStops) {
  return riderCanCarryDeliveryRoute(rider, incomingStops);
}

function getPendingStoreOfferCount(riderId) {
  const now = Date.now();
  return store.deliveryOffers.filter(offer =>
    offer.status === 'OPEN'
    && isRiderOfferUnexpired(offer, riderId, now)
    && offer.riderIds.includes(riderId)
    && !offer.rejectedByIds.includes(riderId)
  ).length;
}

function addStoreDispatchNotification(recipientId, deliveryId, notificationType, payload = {}) {
  store.dispatchNotifications.push({
    id: crypto.randomUUID(),
    recipientId,
    deliveryId,
    notificationType,
    payload,
    createdAt: new Date().toISOString(),
    readAt: null
  });
}

function notifyStoreRidersOfferTaken(riderIds, deliveryId, winningRiderId, businessName) {
  for (const riderId of new Set(riderIds)) {
    if (riderId === winningRiderId) continue;
    addStoreDispatchNotification(riderId, deliveryId, 'OFFER_TAKEN', {
      businessName,
      message: 'Another rider accepted this delivery.'
    });
  }
}

async function notifyStoreRidersOfOffer(riderIds, deliveryId, offerId, businessName, stopCount = 1) {
  for (const riderId of new Set(riderIds)) {
    const payload = { offerId, deliveryId, businessName, stopCount };
    addStoreDispatchNotification(riderId, deliveryId, 'OFFER_RECEIVED', {
      offerId,
      businessName,
      stopCount
    });
    notifyRealtimeRoom(`user:${riderId}`, 'dispatch:offer:incoming', payload);
    await sendBrowserPush(riderId, {
      type: 'OFFER_RECEIVED',
      title: 'New delivery offer',
      body: `${businessName} sent you a delivery offer.`,
      tag: `offer-${offerId}`
    });
  }
}

async function notifyDeliveryParticipants(client, deliveryId, notificationType, payload = {}) {
  const { rows } = await client.query(`
    SELECT delivery.business_id, assignment.rider_id
    FROM dispatch_deliveries AS delivery
    LEFT JOIN delivery_assignments AS assignment
      ON assignment.delivery_id = delivery.delivery_id
     AND assignment.business_id = delivery.business_id
     AND assignment.status = 'ACTIVE'
    WHERE delivery.delivery_id = $1
  `, [deliveryId]);
  const recipients = new Set(rows.flatMap(row =>
    [row.business_id, row.rider_id].filter(Boolean)
  ));
  for (const recipientId of recipients) {
    await client.query(`
      INSERT INTO dispatch_notifications
        (notification_id, recipient_id, delivery_id, notification_type, payload)
      VALUES ($1, $2, $3, $4, $5::jsonb)
    `, [crypto.randomUUID(), recipientId, deliveryId, notificationType, JSON.stringify(payload)]);
  }
}

async function notifyRiderOfOffer(client, riderId, deliveryId, offerId, businessName, stopCount = 1) {
  await client.query(`
    INSERT INTO dispatch_notifications
      (notification_id, recipient_id, delivery_id, notification_type, payload)
    VALUES ($1, $2, $3, 'OFFER_RECEIVED', $4::jsonb)
  `, [
    crypto.randomUUID(),
    riderId,
    deliveryId,
    JSON.stringify({ offerId, businessName, stopCount })
  ]);
  const notification = {
    type: 'OFFER_RECEIVED',
    title: 'New delivery offer',
    body: `${businessName} sent you a delivery offer.`,
    tag: `offer-${offerId}`
  };
  notifyRealtimeRoom(`user:${riderId}`, 'dispatch:offer:incoming', {
    offerId,
    deliveryId,
    businessName,
    stopCount
  }, client);
  await sendBrowserPush(riderId, notification, client);
}

async function notifyRidersOfferTaken(client, riderIds, deliveryId, winningRiderId, businessName) {
  for (const riderId of new Set(riderIds)) {
    if (riderId === winningRiderId) continue;
    await client.query(`
      INSERT INTO dispatch_notifications
        (notification_id, recipient_id, delivery_id, notification_type, payload)
      VALUES ($1, $2, $3, 'OFFER_TAKEN', $4::jsonb)
    `, [
      crypto.randomUUID(),
      riderId,
      deliveryId,
      JSON.stringify({
        businessName,
        message: 'Another rider accepted this delivery.'
      })
    ]);
  }
}

async function syncDispatchDelivery(client, stop) {
  await client.query(`
    INSERT INTO dispatch_deliveries (
      delivery_id, business_id, status, zone_id, pickup_address, pickup_lat, pickup_lng,
      destination_address, destination_lat, destination_lng, package_count,
      package_description, package_size, package_weight_kg, required_vehicle_type,
      rider_earnings_ngn, deadline_at, estimated_price_ngn,
      pricing_rule_version, route_distance_km, route_duration_minutes, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
      $18, $19, $20, $21, NOW())
    ON CONFLICT (delivery_id) DO UPDATE SET
      status = EXCLUDED.status,
      zone_id = EXCLUDED.zone_id,
      pickup_address = EXCLUDED.pickup_address,
      pickup_lat = EXCLUDED.pickup_lat,
      pickup_lng = EXCLUDED.pickup_lng,
      destination_address = EXCLUDED.destination_address,
      destination_lat = EXCLUDED.destination_lat,
      destination_lng = EXCLUDED.destination_lng,
      package_count = EXCLUDED.package_count,
      package_description = EXCLUDED.package_description,
      package_size = EXCLUDED.package_size,
      package_weight_kg = EXCLUDED.package_weight_kg,
      required_vehicle_type = EXCLUDED.required_vehicle_type,
      rider_earnings_ngn = EXCLUDED.rider_earnings_ngn,
      deadline_at = EXCLUDED.deadline_at,
      estimated_price_ngn = EXCLUDED.estimated_price_ngn,
      pricing_rule_version = EXCLUDED.pricing_rule_version,
      route_distance_km = EXCLUDED.route_distance_km,
      route_duration_minutes = EXCLUDED.route_duration_minutes,
      updated_at = NOW()
  `, [
    stop.id,
    stop.ownerAdminId,
    dispatchStatusFromStop(stop),
    stop.zoneId || null,
    stop.pickupAddress || '',
    validCoordinates(stop.pickupLat, stop.pickupLng) ? stop.pickupLat : null,
    validCoordinates(stop.pickupLat, stop.pickupLng) ? stop.pickupLng : null,
    stop.address || '',
    validCoordinates(stop.lat, stop.lng) ? stop.lat : null,
    validCoordinates(stop.lat, stop.lng) ? stop.lng : null,
    Number.isInteger(stop.packages) && stop.packages >= 0 ? stop.packages : 1,
    stop.packageDescription || '',
    stop.packageSize || null,
    Number.isFinite(stop.packageWeightKg) && stop.packageWeightKg > 0 ? stop.packageWeightKg : null,
    stop.requiredVehicleType || null,
    Number.isFinite(stop.riderEarningsNgn) && stop.riderEarningsNgn >= 0 ? stop.riderEarningsNgn : null,
    stop.deliveryDeadlineAt && Number.isFinite(new Date(stop.deliveryDeadlineAt).getTime())
      ? new Date(stop.deliveryDeadlineAt).toISOString()
      : null,
    Number.isFinite(stop.estimatedPriceNgn) && stop.estimatedPriceNgn >= 0 ? stop.estimatedPriceNgn : null,
    Number.isInteger(stop.pricingRuleVersion) && stop.pricingRuleVersion > 0 ? stop.pricingRuleVersion : null,
    Number.isFinite(stop.routeDistanceKm) && stop.routeDistanceKm >= 0 ? stop.routeDistanceKm : null,
    Number.isInteger(stop.routeDurationMinutes) && stop.routeDurationMinutes > 0 ? stop.routeDurationMinutes : null
  ]);
  const status = dispatchStatusFromStop(stop);
  const { rows: latestStatuses } = await client.query(`
    SELECT status FROM delivery_status_history
    WHERE delivery_id = $1
    ORDER BY occurred_at DESC, event_id DESC
    LIMIT 1
  `, [stop.id]);
  if (latestStatuses[0]?.status !== status) {
    await client.query(`
      INSERT INTO delivery_status_history (delivery_id, status, actor_id)
      VALUES ($1, $2, $3)
    `, [stop.id, status, stop.assignedDriverId || stop.ownerAdminId]);
    await notifyDeliveryParticipants(client, stop.id, 'DELIVERY_STATUS', { status });
  }
  if (['DELIVERED', 'FAILED', 'CANCELLED'].includes(status)) {
    const assignmentStatus = status === 'DELIVERED' ? 'COMPLETED' : 'CANCELLED';
    const { rows: endedAssignments } = await client.query(`
      UPDATE delivery_assignments
      SET status = $2, ended_at = NOW(), end_reason = $3
      WHERE delivery_id = $1 AND status = 'ACTIVE'
      RETURNING assignment_id, rider_id
    `, [stop.id, assignmentStatus, status]);
    for (const assignment of endedAssignments) {
      await client.query(`
        INSERT INTO delivery_assignment_history
          (assignment_id, delivery_id, event_type, actor_id, details)
        VALUES ($1, $2, $3, $4, $5::jsonb)
      `, [
        assignment.assignment_id,
        stop.id,
        assignmentStatus,
        stop.assignedDriverId || stop.ownerAdminId,
        JSON.stringify({ status })
      ]);
    }
  }
}

async function hasCurrentDeliveryVerification(client, stop) {
  if (!stop.deliveryVerificationRequired) return true;
  const phone = normalizeRecipientPhone(stop.receiverPhone);
  if (!phone) return false;
  const phoneHash = hashRecipientPhone(phone, deliveryVerificationSecret());
  const { rowCount } = await client.query(`
    SELECT delivery_id
    FROM delivery_verification_codes
    WHERE delivery_id = $1
      AND recipient_phone_hash = $2
      AND sent_at IS NOT NULL
      AND expires_at > NOW()
      AND verified_at IS NULL
      AND failed_attempts < 5
  `, [stop.id, phoneHash]);
  return rowCount > 0;
}

async function filterRelationalCandidatesByCapacity(
  client,
  candidates,
  incomingDeliveryIds,
  { forOfferCreation = false, selectedRiderId = null } = {}
) {
  if (!candidates.length || !incomingDeliveryIds.length) return [];
  const riderIds = [...new Set(candidates.map(candidate => candidate.rider_id))];
  const deliveryIds = [...new Set(incomingDeliveryIds)];
  const { rows: profiles } = await client.query(`
    SELECT rider_id, is_active, is_available, max_package_count, max_package_weight_kg, max_package_size
    FROM rider_dispatch_profiles
    WHERE rider_id = ANY($1::text[])
  `, [riderIds]);
  const { rows: incomingDeliveries } = await client.query(`
    SELECT delivery_id, business_id, package_count AS packages,
           package_weight_kg, package_size
    FROM dispatch_deliveries
    WHERE delivery_id = ANY($1::text[])
  `, [deliveryIds]);
  if (incomingDeliveries.length !== deliveryIds.length) return [];

  const { rows: activeDeliveries } = await client.query(`
    SELECT assignment.rider_id, assignment.delivery_id, assignment.business_id,
           delivery.package_count AS packages, delivery.package_weight_kg,
           delivery.package_size
    FROM delivery_assignments AS assignment
    JOIN dispatch_deliveries AS delivery
      ON delivery.delivery_id = assignment.delivery_id
     AND delivery.business_id = assignment.business_id
    WHERE assignment.rider_id = ANY($1::text[])
      AND assignment.status = 'ACTIVE'
      AND delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED',
        'DELIVERY_FAILED', 'CANCELLED')
  `, [riderIds]);
  const pendingByRider = new Map();
  if (forOfferCreation) {
    const { rows: pendingOffers } = await client.query(`
      SELECT rider_id, COUNT(*)::integer AS pending_offer_count
      FROM (
        SELECT DISTINCT rider_id, 'single:' || batch_id::text AS offer_key
        FROM dispatch_offers
        WHERE rider_id = ANY($1::text[]) AND status = 'PENDING'
          AND (expires_at IS NULL OR expires_at > NOW())
        UNION
        SELECT DISTINCT rider_id, 'group:' || batch_offer_id::text AS offer_key
        FROM delivery_batch_offers
        WHERE rider_id = ANY($1::text[]) AND status = 'PENDING'
          AND (expires_at IS NULL OR expires_at > NOW())
      ) AS pending
      GROUP BY rider_id
    `, [riderIds]);
    for (const offer of pendingOffers) {
      pendingByRider.set(offer.rider_id, Number(offer.pending_offer_count));
    }
  }
  const profilesByRider = new Map(profiles.map(profile => [profile.rider_id, profile]));
  const activeByRider = new Map();
  for (const delivery of activeDeliveries) {
    if (!activeByRider.has(delivery.rider_id)) activeByRider.set(delivery.rider_id, []);
    activeByRider.get(delivery.rider_id).push(delivery);
  }
  return candidates.filter(candidate => {
    const profile = profilesByRider.get(candidate.rider_id);
    const active = activeByRider.get(candidate.rider_id) || [];
    if (!riderCanReceiveDeliveryOffer(
      profile,
      candidate.rider_id,
      selectedRiderId,
      active.length
    )) return false;
    if (forOfferCreation) {
      return riderCanCarryDeliveryRoute(profile, incomingDeliveries)
        && hasPendingOfferCapacity(pendingByRider.get(candidate.rider_id) || 0);
    }
    return riderCanAcceptDeliveryRoute(profile, active, incomingDeliveries);
  }).map(candidate => ({
    ...candidate,
    active_delivery_count: (activeByRider.get(candidate.rider_id) || []).length,
    pending_offer_count: pendingByRider.get(candidate.rider_id) || 0,
    can_accept_now: riderCanAcceptDeliveryRoute(
      profilesByRider.get(candidate.rider_id),
      activeByRider.get(candidate.rider_id) || [],
      incomingDeliveries
    )
  }));
}

async function findRelationalCandidates(
  client,
  deliveryId,
  radiusKm,
  selectedRiderId = null,
  incomingDeliveryIds = [deliveryId]
) {
  const { rows } = await client.query(`
    SELECT profile.rider_id,
      location.latitude AS rider_lat,
      location.longitude AS rider_lng,
      delivery.pickup_lat,
      delivery.pickup_lng,
      search_distance.distance_km,
      EXISTS (
        SELECT 1 FROM delivery_assignments AS active_assignment
        JOIN dispatch_deliveries AS active_delivery
          ON active_delivery.delivery_id = active_assignment.delivery_id
         AND active_delivery.business_id = active_assignment.business_id
        WHERE active_assignment.rider_id = profile.rider_id
          AND active_assignment.status = 'ACTIVE'
          AND active_delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED',
            'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED')
      ) AS has_active_route
    FROM dispatch_deliveries AS delivery
    JOIN rider_dispatch_profiles AS profile
      ON profile.is_active = TRUE
       AND (
         profile.is_available = TRUE
         OR $3::text IS NOT NULL
         OR EXISTS (
           SELECT 1
           FROM delivery_assignments AS active_assignment
           JOIN dispatch_deliveries AS active_delivery
             ON active_delivery.delivery_id = active_assignment.delivery_id
            AND active_delivery.business_id = active_assignment.business_id
           WHERE active_assignment.rider_id = profile.rider_id
             AND active_assignment.status = 'ACTIVE'
             AND active_delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED',
               'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED')
         )
       )
    JOIN rider_current_locations AS location
      ON location.rider_id = profile.rider_id AND location.sharing_enabled = TRUE
    CROSS JOIN LATERAL (
      SELECT 6371 * 2 * ASIN(SQRT(
          POWER(SIN(RADIANS(location.latitude - delivery.pickup_lat) / 2), 2)
          + COS(RADIANS(delivery.pickup_lat)) * COS(RADIANS(location.latitude))
          * POWER(SIN(RADIANS(location.longitude - delivery.pickup_lng) / 2), 2)
        )) AS distance_km
    ) AS search_distance
    WHERE delivery.delivery_id = $1
      AND delivery.pickup_lat IS NOT NULL AND delivery.pickup_lng IS NOT NULL
      AND location.recorded_at >= NOW() - INTERVAL '90 seconds'
      AND ($3::text IS NULL OR profile.rider_id = $3)
      AND (delivery.zone_id IS NULL OR profile.zone_id IS NULL
        OR lower(profile.zone_id) = lower(delivery.zone_id))
      AND (delivery.required_vehicle_type IS NULL
        OR lower(profile.vehicle_type) = lower(delivery.required_vehicle_type))
      AND (delivery.package_weight_kg IS NULL
        OR profile.max_package_weight_kg IS NULL
        OR delivery.package_weight_kg <= profile.max_package_weight_kg)
      AND (delivery.package_size IS NULL OR profile.max_package_size IS NULL
        OR CASE upper(delivery.package_size)
          WHEN 'SMALL' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LARGE' THEN 3 ELSE 99 END
          <= CASE upper(profile.max_package_size)
          WHEN 'SMALL' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LARGE' THEN 3 ELSE 0 END)
      AND NOT EXISTS (
        SELECT 1 FROM delivery_assignments AS active_assignment
        WHERE active_assignment.delivery_id = delivery.delivery_id
          AND active_assignment.status = 'ACTIVE'
      )
      AND (
        search_distance.distance_km <= $2
        OR EXISTS (
          SELECT 1 FROM delivery_assignments AS active_assignment
          JOIN dispatch_deliveries AS active_delivery
            ON active_delivery.delivery_id = active_assignment.delivery_id
           AND active_delivery.business_id = active_assignment.business_id
          WHERE active_assignment.rider_id = profile.rider_id
            AND active_assignment.status = 'ACTIVE'
            AND active_delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED',
              'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED')
        )
      )
    ORDER BY search_distance.distance_km, profile.rider_id
  `, [
    deliveryId,
    radiusKm,
    selectedRiderId
  ]);
  if (!rows.length) return rows;
  const pickup = { lat: Number(rows[0].pickup_lat), lng: Number(rows[0].pickup_lng) };
  const cells = new Set(cellsWithinRadius(pickup.lat, pickup.lng, radiusKm));
  const nearbyRows = rows.flatMap(row => {
    const directDistanceKm = Number(row.distance_km);
    const routeDistanceKm = distanceToActiveRiderRouteKm({
      pickup,
      riderLocation: { lat: Number(row.rider_lat), lng: Number(row.rider_lng) },
      activeStops: getActiveStoreDeliveriesForRider(row.rider_id)
    });
    const withinLocationRadius = directDistanceKm <= radiusKm
      && isWithinSearchCells(cells, Number(row.rider_lat), Number(row.rider_lng));
    if (!isRiderWithinDispatchSearchRadius({
      directDistanceKm: withinLocationRadius ? directDistanceKm : Infinity,
      routeDistanceKm,
      pickupRadiusKm: radiusKm,
      activeDeliveryCount: row.has_active_route ? 1 : 0
    })) return [];
    return [{
      ...row,
      distance_km: Math.min(directDistanceKm, routeDistanceKm),
      route_distance_km: routeDistanceKm
    }];
  }).sort((left, right) =>
    Number(left.distance_km) - Number(right.distance_km)
  );
  return filterRelationalCandidatesByCapacity(
    client,
    nearbyRows,
    incomingDeliveryIds,
    { forOfferCreation: true, selectedRiderId }
  );
}

async function claimDeliveryAssignment({ deliveryId, offerId, ownerAdminId, riderId, relational = false }) {
  if (usesDatabase) {
    if (!databaseRequestClient) throw new Error('The active delivery transaction is unavailable.');
    if (relational) {
      const { rows: lockedProfiles } = await databaseRequestClient.query(`
        SELECT rider_id FROM rider_dispatch_profiles
        WHERE rider_id = $1 AND is_active = TRUE
        FOR UPDATE
      `, [riderId]);
      if (lockedProfiles.length !== 1) return false;
      const eligibleRiders = await filterRelationalCandidatesByCapacity(
        databaseRequestClient,
        [{ rider_id: riderId }],
        [deliveryId]
      );
      if (eligibleRiders.length !== 1) return false;
      const { rows } = await databaseRequestClient.query(`
        INSERT INTO delivery_assignments (
          assignment_id, delivery_id, offer_id, rider_id, business_id, status
        )
        SELECT gen_random_uuid(), offer.delivery_id, offer.offer_id,
          offer.rider_id, offer.business_id, 'ACTIVE'
        FROM dispatch_offers AS offer
        JOIN dispatch_deliveries AS delivery ON delivery.delivery_id = offer.delivery_id
        JOIN rider_dispatch_profiles AS profile
          ON profile.rider_id = offer.rider_id
          AND profile.is_active = TRUE
        JOIN rider_current_locations AS location
          ON location.rider_id = offer.rider_id AND location.sharing_enabled = TRUE
        WHERE offer.batch_id = $1::uuid
          AND offer.delivery_id = $2
          AND offer.business_id = $3
          AND offer.rider_id = $4
          AND offer.status = 'PENDING'
          AND (offer.expires_at IS NULL OR offer.expires_at > NOW())
          AND delivery.status NOT IN ('DELIVERED', 'FAILED', 'CANCELLED')
          AND location.recorded_at >= NOW() - INTERVAL '90 seconds'
          AND (
            profile.is_available = TRUE
            OR EXISTS (
              SELECT 1
              FROM delivery_assignments AS active_assignment
              JOIN dispatch_deliveries AS active_delivery
                ON active_delivery.delivery_id = active_assignment.delivery_id
               AND active_delivery.business_id = active_assignment.business_id
              WHERE active_assignment.rider_id = profile.rider_id
                AND active_assignment.status = 'ACTIVE'
                AND active_delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED',
                  'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED')
            )
          )
          AND (delivery.zone_id IS NULL OR profile.zone_id IS NULL
            OR lower(profile.zone_id) = lower(delivery.zone_id))
          AND (delivery.required_vehicle_type IS NULL
            OR lower(profile.vehicle_type) = lower(delivery.required_vehicle_type))
          AND (delivery.package_weight_kg IS NULL OR profile.max_package_weight_kg IS NULL
            OR delivery.package_weight_kg <= profile.max_package_weight_kg)
          AND (delivery.package_size IS NULL OR profile.max_package_size IS NULL
            OR CASE upper(delivery.package_size)
              WHEN 'SMALL' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LARGE' THEN 3 ELSE 99 END
              <= CASE upper(profile.max_package_size)
              WHEN 'SMALL' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LARGE' THEN 3 ELSE 0 END)
        ON CONFLICT DO NOTHING
        RETURNING assignment_id
      `, [offerId, deliveryId, ownerAdminId, riderId]);
      if (rows.length !== 1) return false;
      const { rows: offeredRiders } = await databaseRequestClient.query(`
        SELECT DISTINCT rider_id FROM dispatch_offers
        WHERE batch_id = $1::uuid AND status = 'PENDING'
      `, [offerId]);

      const { rows: reassignedRecords } = await databaseRequestClient.query(`
        UPDATE delivery_assignments
        SET status = 'REASSIGNED'
        WHERE delivery_id = $1 AND status = 'CANCELLED'
          AND end_reason = 'CANCELLED_BY_PARTY'
        RETURNING assignment_id, offer_id, rider_id
      `, [deliveryId]);
      for (const previousAssignment of reassignedRecords) {
        await databaseRequestClient.query(`
          INSERT INTO delivery_assignment_history
            (assignment_id, delivery_id, event_type, actor_id, details)
          VALUES ($1, $2, 'REASSIGNED', $3, '{"reason":"new_assignment_accepted"}'::jsonb)
        `, [previousAssignment.assignment_id, deliveryId, riderId]);
        if (previousAssignment.offer_id) {
          await databaseRequestClient.query(`
            UPDATE dispatch_offers SET status = 'REASSIGNED'
            WHERE offer_id = $1 AND status = 'CANCELLED'
          `, [previousAssignment.offer_id]);
        }
      }
      await databaseRequestClient.query(`
        UPDATE dispatch_offers
        SET status = CASE WHEN rider_id = $2 THEN 'ACCEPTED' ELSE 'CANCELLED' END,
            responded_at = CASE WHEN rider_id = $2 THEN NOW() ELSE responded_at END
        WHERE batch_id = $1::uuid AND status = 'PENDING'
      `, [offerId, riderId]);
      await notifyRidersOfferTaken(
        databaseRequestClient,
        offeredRiders.map(row => row.rider_id),
        deliveryId,
        riderId,
        store.users.find(user => user.id === ownerAdminId)?.orgName || 'Business'
      );
      await databaseRequestClient.query(`
        UPDATE dispatch_deliveries SET status = 'RIDER_ACCEPTED', updated_at = NOW()
        WHERE delivery_id = $1 AND business_id = $2
      `, [deliveryId, ownerAdminId]);
      const assignment = await databaseRequestClient.query(`
        SELECT assignment_id FROM delivery_assignments
        WHERE delivery_id = $1 AND rider_id = $2 AND status = 'ACTIVE'
      `, [deliveryId, riderId]);
      await databaseRequestClient.query(`
        INSERT INTO delivery_assignment_history
          (assignment_id, delivery_id, event_type, actor_id)
        VALUES ($1, $2, 'ASSIGNED', $3)
      `, [assignment.rows[0].assignment_id, deliveryId, riderId]);
      await databaseRequestClient.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, 'RIDER_ACCEPTED', $2)
      `, [deliveryId, riderId]);
      await notifyDeliveryParticipants(databaseRequestClient, deliveryId, 'RIDER_ACCEPTED', { riderId });
      return true;
    }
    const incomingStop = store.stops.find(stop => stop.id === deliveryId);
    if (!incomingStop || !riderCanAcceptStoreDeliveries(rider, [incomingStop])) return false;
    const { rowCount } = await databaseRequestClient.query(`
      INSERT INTO tobs_delivery_assignments
        (delivery_id, offer_id, owner_admin_id, rider_id)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (delivery_id) DO NOTHING
    `, [deliveryId, offerId, ownerAdminId, riderId]);
    return rowCount === 1;
  }

  const incomingStop = store.stops.find(stop => stop.id === deliveryId);
  if (!incomingStop || !riderCanAcceptStoreDeliveries(rider, [incomingStop])) return false;
  store.deliveryAssignments.push({
    deliveryId,
    offerId,
    ownerAdminId,
    riderId,
    status: 'ACTIVE',
    acceptedAt: new Date().toISOString()
  });
  return true;
}

async function acceptRelationalDeliveryBatch({ batchOfferId, rider, request }) {
  if (!rider) {
    return {
      found: true,
      status: 409,
      error: 'Your rider account is not available to accept this route.'
    };
  }
  const client = databaseRequestClient;
  if (!client) throw new Error('The active delivery transaction is unavailable.');
  await client.query('SAVEPOINT dispatch_batch_accept');
  let savepointOpen = true;
  const reject = async (status, error) => {
    await client.query('ROLLBACK TO SAVEPOINT dispatch_batch_accept');
    await client.query('RELEASE SAVEPOINT dispatch_batch_accept');
    savepointOpen = false;
    return { found: true, status, error };
  };

  try {
    const { rows: batchRows } = await client.query(`
      SELECT batch_offer_id, rider_id, status, expires_at, route
      FROM delivery_batch_offers
      WHERE batch_offer_id::text = $1 AND rider_id = $2
      FOR UPDATE
    `, [batchOfferId, rider.id]);
    if (!batchRows.length) {
      await client.query('RELEASE SAVEPOINT dispatch_batch_accept');
      savepointOpen = false;
      return { found: false };
    }
    const batch = batchRows[0];
    if (batch.status !== 'PENDING'
      || (batch.expires_at !== null && new Date(batch.expires_at).getTime() <= Date.now())) {
      return reject(409, 'This grouped offer has expired or is no longer available.');
    }

    const { rows: profiles } = await client.query(`
      SELECT profile.vehicle_type, profile.max_package_size,
             profile.max_package_weight_kg, profile.max_package_count,
             location.latitude, location.longitude
      FROM rider_dispatch_profiles AS profile
      JOIN rider_current_locations AS location
        ON location.rider_id = profile.rider_id
      WHERE profile.rider_id = $1
        AND profile.is_active = TRUE
        AND location.sharing_enabled = TRUE
        AND location.recorded_at >= NOW() - INTERVAL '90 seconds'
      FOR UPDATE OF profile
    `, [rider.id]);
    if (profiles.length !== 1 || rider.status !== 'ACTIVE'
      || rider.driverProfileComplete === false
      || rider.isTracking !== true) {
      return reject(409, 'Confirm your live location, then check for another delivery.');
    }
    const profile = profiles[0];

    const { rows: deliveries } = await client.query(`
      SELECT item.delivery_id, item.business_id, item.sequence_number,
             delivery.status, delivery.pickup_address, delivery.pickup_lat,
             delivery.pickup_lng, delivery.destination_address,
             delivery.destination_lat, delivery.destination_lng,
             delivery.package_count, delivery.package_size,
             delivery.package_weight_kg, delivery.required_vehicle_type
      FROM delivery_batch_offer_items AS item
      JOIN dispatch_deliveries AS delivery
        ON delivery.delivery_id = item.delivery_id
       AND delivery.business_id = item.business_id
      WHERE item.batch_offer_id = $1
      ORDER BY item.sequence_number
      FOR UPDATE OF item, delivery
    `, [batch.batch_offer_id]);
    if (deliveries.length < 2 || deliveries.length > 5
      || new Set(deliveries.map(delivery => delivery.business_id)).size !== 1) {
      return reject(409, 'This grouped offer is not a supported single-business route.');
    }
    const deliveryIds = deliveries.map(delivery => delivery.delivery_id);
    const eligibleRiders = await filterRelationalCandidatesByCapacity(
      client,
      [{ rider_id: rider.id }],
      deliveryIds
    );
    if (eligibleRiders.length !== 1) {
      return reject(409, 'This route exceeds your remaining delivery or package capacity.');
    }
    const routeStops = deliveryIds.map(id => store.stops.find(stop =>
      stop.id === id && stop.ownerAdminId === deliveries[0].business_id
    ));
    if (routeStops.some(stop => !stop)
      || deliveries.some(delivery => !['FINDING_RIDER', 'UNASSIGNED'].includes(delivery.status))
      || routeStops.some(stop => stop.assignedDriverId)) {
      return reject(409, 'One or more deliveries in this route are no longer available.');
    }
    const firstDelivery = deliveries[0];
    if (deliveries.some(delivery =>
      delivery.pickup_lat !== firstDelivery.pickup_lat
      || delivery.pickup_lng !== firstDelivery.pickup_lng
      || delivery.required_vehicle_type !== firstDelivery.required_vehicle_type
    )) {
      return reject(409, 'The grouped offer does not contain one shared pickup and vehicle type.');
    }
    if (deliveries.some(delivery => delivery.required_vehicle_type
      && String(delivery.required_vehicle_type).toUpperCase()
        !== String(profile.vehicle_type || '').toUpperCase())
      || !riderCanCarryDeliveryRoute(profile, deliveries)) {
      return reject(409, 'This route exceeds your vehicle or delivery capacity.');
    }
    const acceptedDispatchStatus = rider.routeStatus === 'IN_PROGRESS'
      ? 'HEADING_TO_PICKUP'
      : 'RIDER_ACCEPTED';

    const route = typeof batch.route === 'string' ? JSON.parse(batch.route) : batch.route;
    const businessOrigin = route?.businessOrigin
      && validCoordinates(Number(route.businessOrigin.lat), Number(route.businessOrigin.lng))
      ? { lat: Number(route.businessOrigin.lat), lng: Number(route.businessOrigin.lng) }
      : null;
    const radiusKm = Number.isFinite(Number(route?.searchRadiusKm))
      ? Math.min(10, Math.max(0, Number(route.searchRadiusKm)))
      : 5;
    const searchPoints = [
      { lat: Number(firstDelivery.pickup_lat), lng: Number(firstDelivery.pickup_lng) },
      ...(businessOrigin ? [businessOrigin] : [])
    ];
    const riderLocation = {
      lat: Number(profile.latitude),
      lng: Number(profile.longitude)
    };
    if (!validCoordinates(riderLocation.lat, riderLocation.lng)
      || !searchPoints.some(point => distanceInKilometers(riderLocation, point) <= radiusKm)) {
      return reject(409, 'You are no longer within the search area for this trip.');
    }

    const { rows: acceptedBatch } = await client.query(`
      UPDATE delivery_batch_offers
      SET status = 'ACCEPTED', accepted_at = NOW()
      WHERE batch_offer_id = $1 AND rider_id = $2
        AND status = 'PENDING' AND (expires_at IS NULL OR expires_at > NOW())
      RETURNING batch_offer_id
    `, [batch.batch_offer_id, rider.id]);
    if (acceptedBatch.length !== 1) {
      return reject(409, 'This grouped offer is no longer available.');
    }
    const { rows: competingBatchRiders } = await client.query(`
      SELECT DISTINCT batch.rider_id
      FROM delivery_batch_offers AS batch
      JOIN delivery_batch_offer_items AS item
        ON item.batch_offer_id = batch.batch_offer_id
      WHERE item.delivery_id = ANY($1::text[])
        AND batch.status = 'PENDING'
      UNION
      SELECT DISTINCT rider_id
      FROM dispatch_offers
      WHERE delivery_id = ANY($1::text[]) AND status = 'PENDING'
    `, [deliveryIds]);
    const assignmentRows = [];
    for (const delivery of deliveries) {
      const { rows } = await client.query(`
        INSERT INTO delivery_assignments (
          assignment_id, delivery_id, offer_id, rider_id, business_id,
          status, batch_offer_id
        )
        VALUES (gen_random_uuid(), $1, NULL, $2, $3, 'ACTIVE', $4)
        ON CONFLICT DO NOTHING
        RETURNING assignment_id, delivery_id
      `, [delivery.delivery_id, rider.id, delivery.business_id, batch.batch_offer_id]);
      assignmentRows.push(...rows);
    }
    if (assignmentRows.length !== deliveries.length) {
      return reject(409, 'One or more deliveries in this route have already been assigned.');
    }

    await client.query(`
      UPDATE delivery_batch_offers AS other_offer
      SET status = 'CANCELLED'
      WHERE other_offer.status = 'PENDING'
        AND other_offer.batch_offer_id <> $1
        AND EXISTS (
          SELECT 1 FROM delivery_batch_offer_items AS item
          WHERE item.batch_offer_id = other_offer.batch_offer_id
            AND item.delivery_id = ANY($2::text[])
        )
    `, [batch.batch_offer_id, deliveryIds]);
    await client.query(`
      UPDATE dispatch_offers
      SET status = 'CANCELLED', responded_at = NOW()
      WHERE delivery_id = ANY($1::text[]) AND status = 'PENDING'
    `, [deliveryIds]);
    await notifyRidersOfferTaken(
      client,
      competingBatchRiders.map(row => row.rider_id),
      deliveryIds[0],
      rider.id,
      store.users.find(user => user.id === deliveries[0].business_id)?.orgName || 'Business'
    );
    await client.query(`
      UPDATE dispatch_deliveries
      SET status = $2, updated_at = NOW()
      WHERE delivery_id = ANY($1::text[])
    `, [deliveryIds, acceptedDispatchStatus]);
    for (const delivery of deliveries) {
      const assignment = assignmentRows.find(row => row.delivery_id === delivery.delivery_id);
      await client.query(`
        INSERT INTO delivery_assignment_history
          (assignment_id, delivery_id, event_type, actor_id)
        VALUES ($1, $2, 'ASSIGNED', $3)
      `, [assignment.assignment_id, delivery.delivery_id, rider.id]);
      await client.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, $2, $3)
      `, [delivery.delivery_id, acceptedDispatchStatus, rider.id]);
      await notifyDeliveryParticipants(client, delivery.delivery_id, 'RIDER_ACCEPTED', {
        riderId: rider.id,
        batchOfferId: batch.batch_offer_id
      });
    }
    await client.query('RELEASE SAVEPOINT dispatch_batch_accept');
    savepointOpen = false;

    const acceptedAt = new Date().toISOString();
    const acceptedIdSet = new Set(deliveryIds);
    store.stops = store.stops.map(stop => acceptedIdSet.has(stop.id)
      ? {
        ...stop,
        assignedDriverId: rider.id,
        assignedAt: acceptedAt,
        acceptedAt,
        dispatchStatus: acceptedDispatchStatus,
        dispatchStatusHistory: [
          ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
          { status: 'RIDER_ACCEPTED', at: acceptedAt, riderId: rider.id },
          ...(acceptedDispatchStatus === 'RIDER_ACCEPTED'
            ? []
            : [{ status: acceptedDispatchStatus, at: acceptedAt, riderId: rider.id }])
        ]
      }
      : stop);
    for (const deliveryId of deliveryIds) {
      store.deliveryAssignments.push({
        deliveryId,
        offerId: null,
        batchOfferId: batch.batch_offer_id,
        ownerAdminId: deliveries[0].business_id,
        riderId: rider.id,
        status: 'ACTIVE',
        acceptedAt
      });
    }
    store.deliveryOffers = store.deliveryOffers.map(offer =>
      (deliveryIds.includes(offer.stopId) || offer.stopIds?.some(id => acceptedIdSet.has(id)))
        && offer.status === 'OPEN'
        ? { ...offer, status: 'CLOSED' }
        : offer
    );
    rider.availabilityUpdatedAt = acceptedAt;
    rider.routeStatus = rider.routeStatus === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ACCEPTED';
    rider.routeStopCount = store.stops.filter(stop =>
      stop.assignedDriverId === rider.id
      && !['DELIVERED', 'COMPLETED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED']
        .includes(String(stop.dispatchStatus || stop.status || '').toUpperCase())
    ).length;
    rider.routeUpdatedAt = acceptedAt;

    let routeSequenceWarning = '';
    try {
      await updateDriverRouteSequence(rider.id, request);
    } catch (error) {
      routeSequenceWarning = error.message;
      console.warn('Grouped delivery accepted, but its road route could not be calculated:', error.message);
      store.stops = store.stops.map(stop => acceptedIdSet.has(stop.id)
        ? {
          ...stop,
          routeSequence: deliveryIds.indexOf(stop.id) + 1,
          routeOrder: deliveryIds.indexOf(stop.id) + 1,
          routeSequenceStatus: 'UNAVAILABLE',
          routeSequenceError: routeSequenceWarning,
          routeSequenceUpdatedAt: acceptedAt,
          routeStartLocation: riderLocation,
          routeCurrentOrigin: riderLocation
        }
        : stop);
    }
    const acceptedStops = deliveryIds.map(id => store.stops.find(stop => stop.id === id));
    emitRouteUpdated(rider.id, acceptedStops, acceptedAt);
    writeStore();
    return {
      found: true,
      result: {
        stop: acceptedStops[0],
        stops: acceptedStops,
        rider: publicUser(rider),
        ...(routeSequenceWarning ? { routeSequenceWarning } : {})
      }
    };
  } catch (error) {
    if (savepointOpen) {
      try {
        await client.query('ROLLBACK TO SAVEPOINT dispatch_batch_accept');
        await client.query('RELEASE SAVEPOINT dispatch_batch_accept');
      } catch (rollbackError) {
        console.error('Could not roll back grouped delivery acceptance:', rollbackError);
      }
    }
    throw error;
  }
}

function issueSession(response, user, remember = true, superAdminVerified = false) {
  const token = crypto.randomBytes(32).toString('base64url');
  const session = {
    userId: user.id,
    expiresAt: Date.now() + getSessionLifetimeMs(remember),
    superAdminVerified,
    csrfToken: crypto.randomBytes(32).toString('base64url')
  };
  sessions.set(token, session);
  store.sessions = [...store.sessions.filter(item => item.token !== token), { token, ...session }];
  writeStore();
  setSessionCookie(response, token, remember);
  return publicUser(user);
}

function logTermiiDeliveryFailure(context, error) {
  console.error(context, {
    code: typeof error?.code === 'string' ? error.code : 'UNKNOWN',
    status: Number.isInteger(error?.status) ? error.status : null
  });
}

app.disable('x-powered-by');
app.set('trust proxy', isProduction ? 1 : false);
app.use(express.json({ limit: '8mb' }));
app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const requestOrigin = request.get('origin');
  if (requestOrigin && isAllowedBrowserOrigin(request)) {
    response.setHeader('Access-Control-Allow-Origin', requestOrigin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Vary', 'Origin');
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      return response.sendStatus(204);
    }
  }
  next();
});
app.use('/api', (request, response, next) => {
  response.setHeader('Cache-Control', 'private, no-store');
  next();
});
app.get('/api/health', (request, response) => {
  response.json({ ok: true, storage: usesDatabase ? 'postgres' : 'local-json' });
});
app.use('/api', persistentApiState);
app.use((request, response, next) => {
  const cookieHeader = request.headers.cookie || '';
  request.cookies = Object.fromEntries(cookieHeader.split(';').filter(Boolean).map(part => {
    const separator = part.indexOf('=');
    return [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
  }));
  next();
});
app.use('/api', csrfProtection);

app.get('/api/push/config', requireUser, rateLimit({ limit: 30 }), (request, response) => {
  const enabled = webPushConfig.enabled && request.webPushReady === true;
  response.setHeader('Cache-Control', 'private, no-store');
  return response.json({
    enabled,
    publicKey: enabled ? webPushConfig.publicKey : ''
  });
});

app.post('/api/push/subscriptions', requireUser, rateLimit({ limit: 20 }), async (request, response) => {
  if (!webPushConfig.enabled || !request.webPushReady) {
    return response.status(503).json({ error: 'Background browser notifications are not configured on this server.' });
  }
  let subscription;
  try {
    subscription = parseWebPushSubscription(request.body);
  } catch (error) {
    return response.status(400).json({ error: error.message });
  }
  try {
    await databaseRequestClient.query(`
      INSERT INTO web_push_subscriptions
        (subscription_id, user_id, endpoint, p256dh, auth)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (endpoint) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        updated_at = NOW()
    `, [
      crypto.randomUUID(),
      request.user.id,
      subscription.endpoint,
      subscription.p256dh,
      subscription.auth
    ]);
    await databaseRequestClient.query(`
      DELETE FROM web_push_subscriptions
      WHERE subscription_id IN (
        SELECT subscription_id
        FROM web_push_subscriptions
        WHERE user_id = $1
        ORDER BY updated_at DESC
        OFFSET 10
      )
    `, [request.user.id]);
    return response.status(201).json({ ok: true });
  } catch (error) {
    console.error('Could not save an authenticated browser push subscription:', error);
    return response.status(503).json({ error: 'Browser notifications could not be enabled.' });
  }
});

app.delete('/api/push/subscriptions', requireUser, rateLimit({ limit: 20 }), async (request, response) => {
  if (!request.webPushReady) {
    return response.status(503).json({ error: 'Browser notification subscriptions are unavailable.' });
  }
  let subscription;
  try {
    subscription = parseWebPushSubscription(request.body);
  } catch (error) {
    return response.status(400).json({ error: error.message });
  }
  try {
    const { rowCount } = await databaseRequestClient.query(`
      DELETE FROM web_push_subscriptions
      WHERE user_id = $1 AND endpoint = $2
    `, [request.user.id, subscription.endpoint]);
    return response.json({ ok: true, deleted: rowCount > 0 });
  } catch (error) {
    console.error('Could not remove an authenticated browser push subscription:', error);
    return response.status(503).json({ error: 'Browser notifications could not be disabled.' });
  }
});

app.post('/api/auth/register-admin', rateLimit({ limit: 8 }), (request, response) => {
  const name = cleanText(request.body.name, 100);
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;
  const orgName = cleanText(request.body.orgName, 120);
  if (!name || !orgName || !validEmail(email) || typeof password !== 'string' || password.length < 12) {
    return response.status(400).json({ error: 'Enter your name, a valid email, an organization, and a password of at least 12 characters.' });
  }
  if (store.users.some(user => user.email === email)) {
    return response.status(409).json({ error: 'An account already exists for this email.' });
  }

  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    ...passwordHash(password),
    role: 'ADMIN',
    orgName,
    status: 'ACTIVE',
    createdAt: new Date().toISOString()
  };
  store.users.push(user);
  writeStore();
  return response.status(201).json({ user: issueSession(response, user) });
});

app.post('/api/auth/register-passenger', rateLimit({ limit: 10 }), (request, response) => {
  const name = cleanText(request.body.name, 100);
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;
  if (!name || !validEmail(email) || typeof password !== 'string' || password.length < 12) {
    return response.status(400).json({ error: 'Enter your name, a valid email, and a password of at least 12 characters.' });
  }
  if (store.users.some(user => user.email === email)) {
    return response.status(409).json({ error: 'An account already exists for this email.' });
  }
  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    ...passwordHash(password),
    role: 'PASSENGER',
    status: 'ACTIVE',
    createdAt: new Date().toISOString()
  };
  store.users.push(user);
  writeStore();
  return response.status(201).json({ user: issueSession(response, user) });
});

app.post('/api/auth/login', rateLimit({ limit: 12 }), (request, response) => {
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;
  const user = store.users.find(item => item.email === email);
  if (!user || typeof password !== 'string' || !verifyPassword(password, user)) {
    return response.status(401).json({ error: 'Invalid email or password. Please try again.' });
  }
  if (user.role === 'DRIVER' && user.status !== 'ACTIVE') {
    return response.status(403).json({
      error: user.status === 'REJECTED'
        ? 'This driver application was not approved. Contact DropLag support for help.'
        : 'Your driver application is awaiting approval and verification.'
    });
  }
  return response.json({ user: issueSession(response, user, request.body.remember !== false) });
});

app.post('/api/auth/google', rateLimit({ limit: 12 }), async (request, response) => {
  const intent = request.body?.intent;
  if (!['LOGIN', 'REGISTER', 'PREPARE_REGISTER'].includes(intent)) {
    return response.status(400).json({ error: 'Choose whether to log in or register with Google.' });
  }

  let identity;
  try {
    identity = await verifyGoogleCredential(
      request.body?.credential,
      process.env.GOOGLE_CLIENT_ID || ''
    );
  } catch (error) {
    return response.status(Number.isInteger(error.status) ? error.status : 503)
      .json({ error: error.message || 'Google sign-in could not be verified.' });
  }

  if (!validEmail(identity.email)) {
    return response.status(401).json({ error: 'Google returned an invalid email address.' });
  }

  const email = identity.email.toLowerCase();
  const existingUser = store.users.find(user => user.email?.toLowerCase() === email);
  if (intent === 'LOGIN') {
    if (!existingUser) {
      return response.status(404).json({ error: 'No account exists for this Google email. Register first.' });
    }
    if (existingUser.role === 'DRIVER' && existingUser.status !== 'ACTIVE') {
      return response.status(403).json({
        error: existingUser.status === 'REJECTED'
          ? 'This driver application was not approved. Contact DropLag support for help.'
          : 'Your driver application is awaiting approval and verification.'
      });
    }
    return response.json({
      user: issueSession(response, existingUser, request.body.remember !== false)
    });
  }

  if (existingUser) {
    return response.status(409).json({ error: 'An account already exists for this Google email. Log in instead.' });
  }

  const role = request.body?.role;
  if (!['ADMIN', 'DRIVER', 'PASSENGER'].includes(role)) {
    return response.status(400).json({ error: 'Choose Admin, Driver, or Passenger to register with Google.' });
  }

  const name = cleanText(identity.name, 100) || cleanText(email.split('@')[0], 100);
  if (intent === 'PREPARE_REGISTER') {
    return response.json({ profile: { name, email }, role });
  }

  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    role,
    status: 'ACTIVE',
    createdAt: new Date().toISOString()
  };

  if (role === 'ADMIN') {
    user.orgName = cleanText(request.body?.orgName, 120);
    if (!user.orgName) {
      return response.status(400).json({ error: 'Enter your organization or fleet name before registering.' });
    }
  } else if (role === 'DRIVER') {
    const token = cleanText(request.body?.inviteToken, 128);
    const invite = token ? store.invitations.find(item =>
      item.token === token &&
      item.status === 'PENDING' &&
      (!item.email || item.email.toLowerCase() === email)
    ) : null;
    if (token && !invite) {
      return response.status(400).json({ error: 'This application link is invalid or has already been used.' });
    }
    user.orgName = invite?.orgName || 'DropLag Driver Network';
    if (invite?.ownerAdminId) user.ownerAdminId = invite.ownerAdminId;
    user.verificationStatus = 'PROFILE_INCOMPLETE';
    user.driverProfileComplete = false;
    user.isAvailable = false;
    user.isTracking = false;
    user.routeStatus = 'IDLE';
    if (invite) {
      invite.status = 'REGISTERED';
      invite.registeredAt = new Date().toISOString();
    }
  }

  store.users.push(user);
  const publicAccount = issueSession(response, user, request.body.remember !== false);
  return response.status(201).json({
    user: publicAccount,
    ...(role === 'DRIVER' ? {
      onboardingRequired: true,
      message: 'Your account is ready. Complete your driver profile and agree to both onboarding documents to start receiving delivery offers.'
    } : {})
  });
});

app.get('/api/auth/session', (request, response) => {
  const user = sessionUser(request);
  if (!user) return response.status(401).json({ error: 'No active session.' });
  return response.json({ user });
});

app.post('/api/super-admin/login/request-code', rateLimit({ limit: 5 }), async (request, response) => {
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;
  const user = store.users.find(item =>
    item.role === 'ADMIN' && item.email?.toLowerCase() === superAdminEmail
  );

  if (email !== superAdminEmail || !user || typeof password !== 'string' || !verifyPassword(password, user)) {
    return response.status(401).json({ error: 'The owner email or password is incorrect.' });
  }

  if (!termiiEmailConfigured(process.env.TERMII_AUTH_EMAIL_TEMPLATE_ID)) {
    return response.status(503).json({
      error: 'Owner sign-in email is not configured in Termii. Contact the platform administrator.'
    });
  }

  const code = crypto.randomInt(100_000, 1_000_000).toString();
  const { passwordHash: codeHash, passwordSalt: codeSalt } = passwordHash(code);
  const challenge = {
    id: crypto.randomBytes(32).toString('base64url'),
    userId: user.id,
    email: superAdminEmail,
    codeHash,
    codeSalt,
    attempts: 0,
    expiresAt: Date.now() + 10 * 60 * 1000
  };

  try {
    await sendTermiiAuthCodeEmail({
      email: superAdminEmail,
      code,
      purpose: 'Super Admin sign-in',
      expiresInMinutes: 10
    });
  } catch (error) {
    logTermiiDeliveryFailure('Super Admin verification code could not be sent through Termii:', error);
    return response.status(503).json({
      error: 'Owner sign-in email could not be sent. Check the Termii email configuration and template.'
    });
  }

  store.superAdminChallenges = [
    ...store.superAdminChallenges.filter(item => item.expiresAt > Date.now() && item.userId !== user.id),
    challenge
  ];
  writeStore();
  return response.json({
    challengeId: challenge.id,
    message: `A one-time code was sent to ${superAdminEmail}.`
  });
});

app.post('/api/super-admin/login/verify-code', rateLimit({ limit: 10 }), (request, response) => {
  const challengeId = cleanText(request.body.challengeId, 128);
  const code = cleanText(request.body.code, 6);
  const challenge = store.superAdminChallenges.find(item => item.id === challengeId);

  if (!challenge || challenge.expiresAt <= Date.now() || !/^\d{6}$/.test(code)) {
    return response.status(401).json({ error: 'The sign-in code is invalid or expired. Request a new code.' });
  }

  challenge.attempts += 1;
  if (!verifyPassword(code, { passwordSalt: challenge.codeSalt, passwordHash: challenge.codeHash })) {
    if (challenge.attempts >= 5) {
      store.superAdminChallenges = store.superAdminChallenges.filter(item => item.id !== challenge.id);
    }
    writeStore();
    return response.status(401).json({ error: challenge.attempts >= 5
      ? 'Too many incorrect codes. Request a new sign-in code.'
      : 'The sign-in code is incorrect.' });
  }

  const user = store.users.find(item =>
    item.id === challenge.userId && item.role === 'ADMIN' && item.email?.toLowerCase() === superAdminEmail
  );
  store.superAdminChallenges = store.superAdminChallenges.filter(item => item.id !== challenge.id);
  if (!user) {
    writeStore();
    return response.status(401).json({ error: 'The owner account is no longer available.' });
  }

  return response.json({ user: issueSession(response, user, true, true) });
});

app.get('/api/auth/csrf', requireUser, (request, response) => {
  const token = request.cookies?.[sessionCookie];
  const session = sessions.get(token);
  if (!session) return response.status(401).json({ error: 'Please sign in to continue.' });
  if (!session.csrfToken) {
    session.csrfToken = crypto.randomBytes(32).toString('base64url');
    const storedSession = store.sessions.find(item => item.token === token);
    if (storedSession) storedSession.csrfToken = session.csrfToken;
    writeStore();
  }
  return response.json({ csrfToken: session.csrfToken });
});

app.get('/api/super-admin/session', (request, response) => {
  const user = sessionUser(request);
  if (!user) return response.json({ status: 'signed-out' });
  if (!isSuperAdmin(user)) return response.json({ status: 'denied', user });

  const session = sessions.get(request.cookies?.[sessionCookie]);
  if (!session?.superAdminVerified) return response.json({ status: 'needs-verification', user });
  return response.json({ status: 'ready', user });
});

app.get('/api/super-admin/overview', requireUser, requireSuperAdmin, (request, response) => {
  const admins = store.users.filter(user => user.role === 'ADMIN');
  const drivers = store.users.filter(user => user.role === 'DRIVER');
  const adminById = new Map(admins.map(admin => [admin.id, admin]));
  const driverById = new Map(drivers.map(driver => [driver.id, driver]));

  const businesses = admins.map(admin => ({
    id: admin.id,
    name: admin.orgName || admin.name,
    administrator: admin.name,
    email: admin.email,
    status: admin.status || 'ACTIVE',
    createdAt: admin.createdAt || null,
    driverCount: drivers.filter(driver => driver.ownerAdminId === admin.id).length,
    deliveryCount: store.stops.filter(stop => stop.ownerAdminId === admin.id).length
  }));
  const safeDrivers = drivers.map(driver => ({
    id: driver.id,
    name: driver.name,
    email: driver.email,
    phone: driver.phone || '',
    businessName: driver.orgName || adminById.get(driver.ownerAdminId)?.orgName || 'Unknown business',
    status: driver.status || 'ACTIVE',
    verificationStatus: driver.verificationStatus || (driver.status === 'ACTIVE' ? 'VERIFIED' : 'PENDING'),
    verifiedAt: driver.verifiedAt || null,
    isAvailable: driver.isAvailable === true,
    routeStatus: driver.routeStatus || 'IDLE',
    isTracking: Boolean(driver.isTracking),
    lat: Number.isFinite(driver.lat) ? driver.lat : null,
    lng: Number.isFinite(driver.lng) ? driver.lng : null,
    locationUpdatedAt: driver.locationUpdatedAt || null,
    zone: driver.zone || '',
    vehicle: driver.vehicle || ''
  }));
  const deliveries = store.stops.map(stop => ({
    id: stop.id,
    name: stop.name,
    address: stop.address,
    businessName: adminById.get(stop.ownerAdminId)?.orgName || 'Unknown business',
    driverName: driverById.get(stop.assignedDriverId)?.name || 'Unassigned',
    status: stop.status || 'PENDING',
    priority: stop.priority || 'NORMAL',
    packages: Number.isFinite(stop.packages) ? stop.packages : 0,
    lat: Number.isFinite(stop.lat) ? stop.lat : null,
    lng: Number.isFinite(stop.lng) ? stop.lng : null,
    deliveredAt: stop.deliveredAt || null
  }));
  const invitations = store.invitations.map(invite => ({
    id: invite.id,
    email: invite.email || '',
    businessName: adminById.get(invite.ownerAdminId)?.orgName || invite.orgName || 'Unknown business',
    status: invite.status || 'PENDING',
    createdAt: invite.createdAt || null,
    registeredAt: invite.registeredAt || null
  }));

  return response.json({
    generatedAt: new Date().toISOString(),
    businesses,
    drivers: safeDrivers,
    deliveries,
    invitations,
    supportThreads: store.supportThreads
      .slice()
      .sort((left, right) => new Date(right.updatedAt || right.createdAt).getTime() - new Date(left.updatedAt || left.createdAt).getTime())
      .map(thread => ({
        id: thread.id,
        userId: thread.userId,
        userName: thread.userName,
        userRole: thread.userRole,
        caseId: thread.caseId,
        status: thread.status,
        assignedTo: thread.assignedTo || 'CUSTOMER_CARE',
        escalatedAt: thread.escalatedAt || null,
        updatedAt: thread.updatedAt || thread.createdAt,
        messages: (thread.messages || []).slice(-2)
      })),
    health: {
      status: 'OPERATIONAL',
      storage: usesDatabase ? 'PostgreSQL' : 'Local JSON',
      uptimeSeconds: Math.floor(process.uptime())
    }
  });
});

app.get('/api/super-admin/drivers/:id/application', requireUser, requireSuperAdmin, async (request, response) => {
  const driver = store.users.find(user => user.id === request.params.id && user.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver application not found.' });
  try {
    const encryptedPayload = databaseRequestClient
      ? (await databaseRequestClient.query(
        'SELECT encrypted_payload FROM tobs_driver_applications WHERE driver_id = $1',
        [driver.id]
      )).rows[0]?.encrypted_payload
      : store.driverApplications.find(application => application.driverId === driver.id)?.encryptedPayload;
    if (!encryptedPayload) return response.status(404).json({ error: 'No driver identity application was found.' });
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ application: decryptDriverApplication(encryptedPayload) });
  } catch (error) {
    console.error('Could not read the protected driver application:', error.message);
    return response.status(error.status || 503).json({
      error: error.status === 503
        ? error.message
        : 'The protected driver application could not be opened.'
    });
  }
});

app.post('/api/super-admin/drivers/:id/verification', requireUser, requireSuperAdmin, async (request, response) => {
  const action = request.body.action;
  if (!['approve', 'reject'].includes(action)) {
    return response.status(400).json({ error: 'Choose approve or reject for this driver application.' });
  }
  const driver = store.users.find(user => user.id === request.params.id && user.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver application not found.' });
  if (request.dispatchSchemaReady) {
    try {
      if (driver.ownerAdminId) {
        await databaseRequestClient.query(`
          INSERT INTO dispatch_business_riders (business_id, rider_id, zone_id)
          VALUES ($1, $2, $3)
          ON CONFLICT (business_id, rider_id)
          DO UPDATE SET zone_id = EXCLUDED.zone_id, active = TRUE
        `, [driver.ownerAdminId, driver.id, driver.zone || null]);
      }
      await databaseRequestClient.query(`
        INSERT INTO rider_dispatch_profiles
          (rider_id, is_active, is_available, vehicle_type, zone_id, updated_at)
        VALUES ($1, $2, FALSE, $3, $4, NOW())
        ON CONFLICT (rider_id)
        DO UPDATE SET is_active = EXCLUDED.is_active,
          is_available = FALSE, vehicle_type = EXCLUDED.vehicle_type,
          zone_id = EXCLUDED.zone_id, updated_at = NOW()
      `, [
        driver.id,
        action === 'approve',
        driver.vehicleType || null,
        driver.zone || null
      ]);
    } catch (error) {
      console.error('Could not update driver verification profile:', error);
      return response.status(503).json({ error: 'Driver verification could not be saved right now.' });
    }
  }
  driver.status = action === 'approve' ? 'ACTIVE' : 'REJECTED';
  driver.verificationStatus = action === 'approve' ? 'VERIFIED' : 'REJECTED';
  driver.verifiedAt = action === 'approve' ? new Date().toISOString() : null;
  driver.verifiedBy = action === 'approve' ? request.user.id : null;
  driver.isAvailable = false;
  driver.availabilityUpdatedAt = new Date().toISOString();
  if (databaseRequestClient) {
    await databaseRequestClient.query(`
      UPDATE tobs_driver_applications
      SET reviewed_at = NOW(), reviewed_by = $2, updated_at = NOW()
      WHERE driver_id = $1
    `, [driver.id, request.user.id]);
  } else {
    const application = store.driverApplications.find(item => item.driverId === driver.id);
    if (application) {
      application.reviewedAt = new Date().toISOString();
      application.reviewedBy = request.user.id;
    }
  }
  writeStore();
  return response.json({ driver: {
    id: driver.id,
    status: driver.status,
    verificationStatus: driver.verificationStatus,
    verifiedAt: driver.verifiedAt
  } });
});

app.delete('/api/super-admin/drivers/:id', requireUser, requireSuperAdmin, async (request, response) => {
  const driver = store.users.find(user => user.id === request.params.id && user.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver account not found.' });
  const directConversationId = `driver:${driver.id}`;
  const relatedSupportThreads = store.supportThreads
    .filter(thread => thread.userId === driver.id)
    .map(thread => thread.id);
  try {
    if (request.dispatchSchemaReady) {
      const { rows: activeAssignments } = await databaseRequestClient.query(`
        UPDATE delivery_assignments
        SET status = 'CANCELLED', ended_at = NOW(), end_reason = 'CANCELLED_BY_PLATFORM'
        WHERE rider_id = $1 AND status = 'ACTIVE'
        RETURNING assignment_id, delivery_id, business_id
      `, [driver.id]);
      for (const assignment of activeAssignments) {
        await databaseRequestClient.query(`
          INSERT INTO delivery_assignment_history (assignment_id, delivery_id, event_type, actor_id)
          VALUES ($1, $2, 'CANCELLED', $3)
        `, [assignment.assignment_id, assignment.delivery_id, request.user.id]);
        await databaseRequestClient.query(`
          UPDATE dispatch_deliveries SET status = 'FINDING_RIDER', updated_at = NOW()
          WHERE delivery_id = $1
            AND status NOT IN ('DELIVERED', 'FAILED', 'CANCELLED')
        `, [assignment.delivery_id]);
      }
      await databaseRequestClient.query(`
        UPDATE dispatch_offers SET status = 'CANCELLED', responded_at = NOW()
        WHERE rider_id = $1 AND status IN ('PENDING', 'ACCEPTED')
      `, [driver.id]);
      await databaseRequestClient.query(`
        UPDATE dispatch_business_riders SET active = FALSE
        WHERE rider_id = $1
      `, [driver.id]);
      await databaseRequestClient.query(`
        UPDATE rider_dispatch_profiles SET is_active = FALSE, is_available = FALSE, updated_at = NOW()
        WHERE rider_id = $1
      `, [driver.id]);
      await databaseRequestClient.query('DELETE FROM rider_current_locations WHERE rider_id = $1', [driver.id]);
      await databaseRequestClient.query('DELETE FROM delivery_messages WHERE rider_id = $1', [driver.id]);
      await databaseRequestClient.query(`
        DELETE FROM dispatch_calls
        WHERE caller_id = $1 OR recipient_id = $1 OR rider_id = $1
          OR support_thread_id = $2 OR support_thread_id = ANY($3::text[])
      `, [driver.id, directConversationId, relatedSupportThreads]);
      await databaseRequestClient.query('DELETE FROM dispatch_notifications WHERE recipient_id = $1', [driver.id]);
      await databaseRequestClient.query('DELETE FROM superadmin_driver_messages WHERE driver_id = $1', [driver.id]);
      await databaseRequestClient.query('DELETE FROM tobs_driver_applications WHERE driver_id = $1', [driver.id]);
    } else {
      store.driverApplications = store.driverApplications.filter(application => application.driverId !== driver.id);
      store.deliveryAssignments = store.deliveryAssignments.map(assignment =>
        assignment.riderId === driver.id && assignment.status === 'ACTIVE'
          ? { ...assignment, status: 'CANCELLED', endReason: 'CANCELLED_BY_PLATFORM' }
          : assignment
      );
    }

    store.stops = store.stops.map(stop => {
      if (stop.assignedDriverId !== driver.id) return stop;
      const isTerminal = ['DELIVERED', 'FAILED', 'CANCELLED'].includes(
        String(stop.dispatchStatus || stop.status || '').toUpperCase()
      );
      return {
        ...stop,
        assignedDriverId: null,
        ...(isTerminal ? {} : { dispatchStatus: 'FINDING_RIDER' })
      };
    });
    store.deliveryOffers = store.deliveryOffers.filter(offer => offer.riderId !== driver.id);
    store.invitations = store.invitations.filter(invite => invite.email !== driver.email);
    store.supportThreads = store.supportThreads.filter(thread => thread.userId !== driver.id);
    store.sessions = store.sessions.filter(session => session.userId !== driver.id);
    for (const [token, session] of sessions) {
      if (session.userId === driver.id) sessions.delete(token);
    }
    store.users = store.users.filter(user => user.id !== driver.id);
    writeStore();
    disconnectRealtimeRoom(`user:${driver.id}`);
    return response.json({ deleted: true });
  } catch (error) {
    console.error('Could not permanently delete the driver account:', error);
    return response.status(503).json({ error: 'The driver account could not be deleted right now.' });
  }
});

app.post('/api/auth/logout', (request, response) => {
  const token = request.cookies?.[sessionCookie];
  if (token) {
    const session = sessions.get(token);
    if (session?.userId) disconnectRealtimeRoom(`user:${session.userId}`);
    sessions.delete(token);
    store.sessions = store.sessions.filter(session => session.token !== token);
    writeStore();
  }
  response.clearCookie(sessionCookie, {
    httpOnly: true,
    secure: isProduction,
    sameSite: frontendOrigin && isProduction ? 'none' : 'strict',
    path: '/'
  });
  return response.json({ ok: true });
});

app.post('/api/auth/password-reset', rateLimit({ limit: 5 }), async (request, response) => {
  const email = cleanText(request.body.email, 254).toLowerCase();
  if (!validEmail(email)) return response.status(400).json({ error: 'Enter a valid account email address.' });
  if (!termiiEmailConfigured(process.env.TERMII_AUTH_EMAIL_TEMPLATE_ID)) {
    return response.status(503).json({
      error: 'Password recovery email is not configured in Termii. Please contact your fleet administrator.'
    });
  }

  const user = store.users.find(item => item.email === email);
  if (user) {
    const code = crypto.randomInt(10_000_000, 100_000_000).toString();
    const { passwordHash: codeHash, passwordSalt: codeSalt } = passwordHash(code);
    const previousResets = store.passwordResets;
    store.passwordResets = [
      ...previousResets.filter(item => item.userId !== user.id),
      {
        codeHash,
        codeSalt,
        userId: user.id,
        expiresAt: Date.now() + 15 * 60 * 1000
      }
    ];
    writeStore();
    try {
      await sendTermiiAuthCodeEmail({
        email: user.email,
        code,
        purpose: 'password recovery',
        expiresInMinutes: 15
      });
    } catch (error) {
      logTermiiDeliveryFailure('Password recovery code email delivery failed through Termii:', error);
      store.passwordResets = previousResets;
      writeStore();
      return response.status(503).json({
        error: 'Password recovery code could not be sent. Check the Termii email configuration.'
      });
    }
  }
  return response.json({
    message: 'If an account exists, a recovery code has been sent to its email.'
  });
});

app.post('/api/auth/password-reset/complete', rateLimit({ limit: 10 }), (request, response) => {
  const token = cleanText(request.body.token, 128);
  const code = cleanText(request.body.code, 8);
  const password = request.body.password;
  const reset = token
    ? store.passwordResets.find(item =>
      item.tokenHash === crypto.createHash('sha256').update(token).digest('hex') && item.expiresAt > Date.now()
    )
    : /^\d{8}$/.test(code)
      ? store.passwordResets.find(item =>
        item.codeSalt
        && item.codeHash
        && verifyPassword(code, { passwordSalt: item.codeSalt, passwordHash: item.codeHash })
        && item.expiresAt > Date.now()
      )
      : null;
  if (!reset) return response.status(400).json({ error: 'This password reset code is invalid or expired. Request a new one.' });
  if (typeof password !== 'string' || password.length < 12) {
    return response.status(400).json({ error: 'Choose a password with at least 12 characters.' });
  }
  const user = store.users.find(item => item.id === reset.userId);
  if (!user) return response.status(400).json({ error: 'This password reset code or link is invalid or expired. Request a new one.' });
  Object.assign(user, passwordHash(password));
  store.passwordResets = store.passwordResets.filter(item => item.userId !== user.id);
  for (const [sessionToken, session] of sessions) {
    if (session.userId === user.id) sessions.delete(sessionToken);
  }
  store.sessions = store.sessions.filter(session => session.userId !== user.id);
  disconnectRealtimeRoom(`user:${user.id}`);
  writeStore();
  return response.json({ ok: true });
});

app.get('/api/invitations/:token', rateLimit({ limit: 30 }), (request, response) => {
  const invite = store.invitations.find(item => item.token === request.params.token && item.status === 'PENDING');
  if (!invite) return response.status(404).json({ error: 'This application link is invalid, expired, or already used.' });
  return response.json({ email: invite.email, orgName: invite.orgName });
});

app.post('/api/auth/register-driver', rateLimit({ limit: 10 }), (request, response) => {
  const name = cleanText(request.body.name, 100);
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;
  const token = cleanText(request.body.inviteToken, 128);
  const invite = token ? store.invitations.find(item =>
    item.token === token &&
    item.status === 'PENDING' &&
    (!item.email || item.email === email)
  ) : null;
  if (token && !invite) {
    return response.status(400).json({ error: 'This invitation link is invalid or has already been used.' });
  }
  if (!name || !validEmail(email) || typeof password !== 'string' || password.length < 12) {
    return response.status(400).json({ error: 'Enter your full name, a valid email address, and a password of at least 12 characters.' });
  }
  if (store.users.some(user => user.email === email)) {
    return response.status(409).json({ error: 'An account already exists for this email.' });
  }
  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    ...passwordHash(password),
    role: 'DRIVER',
    orgName: invite?.orgName || 'DropLag Driver Network',
    ...(invite?.ownerAdminId ? { ownerAdminId: invite.ownerAdminId } : {}),
    status: 'ACTIVE',
    verificationStatus: 'PROFILE_INCOMPLETE',
    driverProfileComplete: false,
    isAvailable: false,
    isTracking: false,
    routeStatus: 'IDLE',
    createdAt: new Date().toISOString()
  };
  if (invite) {
    invite.status = 'REGISTERED';
    invite.registeredAt = new Date().toISOString();
  }
  store.users.push(user);
  const publicAccount = issueSession(response, user);
  return response.status(201).json({
    user: publicAccount,
    onboardingRequired: true,
    message: 'Your account is ready. Complete your driver profile and agree to both onboarding documents to start receiving delivery offers.'
  });
});

app.get('/api/users', requireUser, (request, response) => {
  const users = request.user.role === 'ADMIN'
    ? store.users.filter(user =>
      user.id === request.user.id
      || user.ownerAdminId === request.user.id
      || (user.role === 'DRIVER' && store.stops.some(stop =>
        stop.ownerAdminId === request.user.id
        && stop.assignedDriverId === user.id
        && ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION']
          .includes(dispatchStatusFromStop(stop))
      ))
    )
    : [
      request.user,
      ...store.users.filter(user =>
        user.role === 'ADMIN'
        && store.stops.some(stop =>
          stop.assignedDriverId === request.user.id
          && stop.ownerAdminId === user.id
        )
      )
    ];
  return response.json({ users: users.map(user => publicUserForViewer(user, request.user)) });
});

app.get('/api/users/me/driver-application', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a driver can view a private driver application.' });
  }
  try {
    const encryptedPayload = await loadEncryptedDriverApplication(request.user.id);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({
      application: encryptedPayload ? decryptDriverApplication(encryptedPayload) : null
    });
  } catch (error) {
    console.error('Could not load the driver’s private application:', error.message);
    return response.status(error.status || 503).json({
      error: error.status === 503
        ? error.message
        : 'The private driver profile could not be opened.'
    });
  }
});

app.put('/api/users/me/driver-application', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a driver can submit a private driver application.' });
  }
  const driver = store.users.find(user => user.id === request.user.id && user.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver account not found.' });
  if (driver.driverProfileComplete === true) {
    return response.status(409).json({ error: 'Your driver profile is already complete. Update payout details from your profile.' });
  }
  const application = request.body.application;
  const vehicleType = cleanText(request.body.vehicleType, 32).toUpperCase();
  const applicationError = validateDriverApplication(application, vehicleType);
  if (applicationError) return response.status(400).json({ error: applicationError });

  const now = new Date().toISOString();
  const savedApplication = {
    ...application,
    fullName: cleanText(application.fullName, 100),
    identityNumber: cleanText(application.identityNumber, 64).replace(/\s/g, '').toUpperCase(),
    nextOfKinIdentityNumber: cleanText(application.nextOfKinIdentityNumber, 64).replace(/\s/g, '').toUpperCase(),
    phone: cleanText(application.phone, 40),
    nextOfKinPhone: cleanText(application.nextOfKinPhone, 40),
    zone: cleanText(application.zone, 100),
    vehicle: cleanText(application.vehicle, 100),
    vehicleType,
    termsAcceptedAt: now,
    termsVersion: DRIVER_TERMS_VERSION,
    dataNoticeAcceptedAt: now,
    dataNoticeVersion: DRIVER_DATA_NOTICE_VERSION,
    nextOfKinConsentAt: now,
    profileCompletedAt: now
  };
  delete savedApplication.termsSignature;

  try {
    await saveEncryptedDriverApplication(driver.id, savedApplication);
    Object.assign(driver, {
      name: savedApplication.fullName,
      phone: savedApplication.phone,
      zone: savedApplication.zone,
      vehicle: savedApplication.vehicle,
      vehicleType,
      status: 'ACTIVE',
      verificationStatus: 'SELF_REGISTERED',
      driverProfileComplete: true,
      isAvailable: false,
      availabilityUpdatedAt: now,
      routeStatus: 'IDLE'
    });
    if (request.dispatchSchemaReady) {
      await databaseRequestClient.query(`
        INSERT INTO rider_dispatch_profiles
          (rider_id, is_active, is_available, vehicle_type, zone_id, updated_at)
        VALUES ($1, TRUE, FALSE, $2, $3, NOW())
        ON CONFLICT (rider_id)
        DO UPDATE SET is_active = TRUE, is_available = FALSE,
          vehicle_type = EXCLUDED.vehicle_type, zone_id = EXCLUDED.zone_id,
          updated_at = NOW()
      `, [driver.id, vehicleType, driver.zone || null]);
    }
    writeStore();
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ user: publicUser(driver) });
  } catch (error) {
    console.error('Could not securely save the completed driver profile:', error.message);
    return response.status(error.status || 503).json({
      error: error.status === 503
        ? error.message
        : 'Your driver profile could not be saved securely. Please try again.'
    });
  }
});

app.get('/api/users/me/payout', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a driver can view private payout details.' });
  }
  try {
    const encryptedPayload = await loadEncryptedDriverApplication(request.user.id);
    if (!encryptedPayload) return response.status(404).json({ error: 'Complete your driver profile before adding payout details.' });
    const application = decryptDriverApplication(encryptedPayload);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({
      bankName: application.bankName || '',
      bankAccountNumber: application.bankAccountNumber || ''
    });
  } catch (error) {
    console.error('Could not load the driver’s payout details:', error.message);
    return response.status(error.status || 503).json({
      error: error.status === 503
        ? error.message
        : 'Your payout details could not be opened.'
    });
  }
});

app.put('/api/users/me/payout', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a driver can update private payout details.' });
  }
  if (request.user.driverProfileComplete === false) {
    return response.status(403).json({ error: 'Complete your driver profile before adding payout details.' });
  }
  const bankName = cleanText(request.body.bankName, 100);
  const bankAccountNumber = String(request.body.bankAccountNumber || '').replace(/\s/g, '');
  if (!bankName || !/^\d{10}$/.test(bankAccountNumber)) {
    return response.status(400).json({ error: 'Choose a bank and enter a valid 10-digit account number.' });
  }
  try {
    const encryptedPayload = await loadEncryptedDriverApplication(request.user.id);
    if (!encryptedPayload) return response.status(404).json({ error: 'Complete your driver profile before adding payout details.' });
    const application = decryptDriverApplication(encryptedPayload);
    application.bankName = bankName;
    application.bankAccountNumber = bankAccountNumber;
    application.payoutDetailsUpdatedAt = new Date().toISOString();
    await saveEncryptedDriverApplication(request.user.id, application);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ ok: true, bankName });
  } catch (error) {
    console.error('Could not securely save the driver’s payout details:', error.message);
    return response.status(error.status || 503).json({
      error: error.status === 503
        ? error.message
        : 'Your payout details could not be saved securely.'
    });
  }
});

app.get('/api/support/threads', requireUser, requireSupportAccess, (request, response) => {
  const visibleThreads = store.supportThreads.filter(thread => {
    if (request.user.role === 'CUSTOMER_CARE' || isSuperAdmin(request.user)) return true;
    return thread.userId === request.user.id;
  }).sort((left, right) => new Date(right.updatedAt || right.createdAt).getTime() - new Date(left.updatedAt || left.createdAt).getTime());

  response.json({
    threads: visibleThreads.map(thread => ({
      ...thread,
      messages: Array.isArray(thread.messages) ? thread.messages.slice(-12) : []
    }))
  });
});

app.post('/api/customer-care/threads/:id/reply', requireUser, requireCustomerCare, (request, response) => {
  const text = cleanText(request.body.text, 2000);
  if (!text) return response.status(400).json({ error: 'Write a reply before sending.' });

  const thread = store.supportThreads.find(item => item.id === request.params.id);
  if (!thread) return response.status(404).json({ error: 'Support case not found.' });

  const message = {
    id: crypto.randomUUID(),
    sender: 'CUSTOMER_CARE',
    senderName: request.user.name,
    text,
    createdAt: new Date().toISOString()
  };
  thread.messages = [...(thread.messages || []), message];
  thread.status = 'IN_PROGRESS';
  thread.assignedTo = request.user.email;
  thread.updatedAt = message.createdAt;
  delete thread.resolvedAt;
  writeStore();

  return response.json({ thread: { ...thread, messages: thread.messages.slice(-12) } });
});

app.patch('/api/customer-care/threads/:id', requireUser, requireCustomerCare, (request, response) => {
  const status = cleanText(request.body.status, 20);
  if (!['OPEN', 'IN_PROGRESS', 'RESOLVED'].includes(status)) {
    return response.status(400).json({ error: 'The support case status is invalid.' });
  }

  const thread = store.supportThreads.find(item => item.id === request.params.id);
  if (!thread) return response.status(404).json({ error: 'Support case not found.' });

  thread.status = status;
  thread.updatedAt = new Date().toISOString();
  if (status === 'RESOLVED') thread.resolvedAt = thread.updatedAt;
  else delete thread.resolvedAt;
  writeStore();

  return response.json({ thread: { ...thread, messages: (thread.messages || []).slice(-12) } });
});

app.post('/api/support/chat', requireUser, requireSupportAccess, (request, response) => {
  const message = cleanText(request.body.message, 2000);
  if (!message) return response.status(400).json({ error: 'Type a question or issue before sending.' });

  const threadId = cleanText(request.body.threadId, 128);
  let thread = threadId
    ? store.supportThreads.find(item => item.id === threadId && item.userId === request.user.id)
    : null;

  if (!thread) {
    thread = {
      id: `support-${crypto.randomUUID()}`,
      userId: request.user.id,
      userName: request.user.name,
      userRole: request.user.role,
      caseId: `CASE-${Date.now().toString().slice(-6)}`,
      status: 'OPEN',
      assignedTo: 'CUSTOMER_CARE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: []
    };
    store.supportThreads.unshift(thread);
  }

  const userMessage = {
    id: crypto.randomUUID(),
    sender: 'USER',
    text: message,
    createdAt: new Date().toISOString()
  };
  if (thread.status === 'RESOLVED') thread.status = 'OPEN';
  thread.messages = [...(thread.messages || []), userMessage];

  const reply = buildSupportBotReply(message);
  if (reply.escalated || thread.status === 'ESCALATED') {
    thread.status = 'ESCALATED';
    thread.assignedTo = 'CUSTOMER_CARE';
    thread.escalatedAt = new Date().toISOString();
  }

  const botMessage = {
    id: crypto.randomUUID(),
    sender: 'BOT',
    text: reply.text,
    createdAt: new Date().toISOString(),
    escalated: reply.escalated
  };

  thread.messages = [...(thread.messages || []), botMessage];
  thread.updatedAt = new Date().toISOString();
  writeStore();

  return response.json({
    thread: {
      ...thread,
      messages: thread.messages.slice(-12)
    },
    reply: botMessage
  });
});

app.get('/api/super-admin/customer-care', requireUser, requireSupportAccess, (request, response) => {
  const sendThreads = () => {
    const visibleThreads = store.supportThreads.filter(thread =>
      request.user.role === 'CUSTOMER_CARE' || isSuperAdmin(request.user) || thread.userId === request.user.id
    ).sort((left, right) => new Date(right.updatedAt || right.createdAt).getTime() - new Date(left.updatedAt || left.createdAt).getTime());

    return response.json({
      threads: visibleThreads.map(thread => ({
        ...thread,
        messages: Array.isArray(thread.messages) ? thread.messages.slice(-12) : []
      }))
    });
  };

  return isSuperAdmin(request.user)
    ? requireSuperAdmin(request, response, sendThreads)
    : sendThreads();
});

app.post('/api/super-admin/customer-care', requireUser, rateLimit({ limit: 30 }), (request, response, next) => {
  const action = cleanText(request.body.action, 20);

  if (action === 'chat') {
    if (!['ADMIN', 'DRIVER'].includes(request.user.role)) {
      return response.status(403).json({ error: 'This account cannot start a Customer Care chat.' });
    }
    const message = cleanText(request.body.message, 2000);
    if (!message) return response.status(400).json({ error: 'Type a question or issue before sending.' });

    const threadId = cleanText(request.body.threadId, 128);
    let thread = threadId
      ? store.supportThreads.find(item => item.id === threadId && item.userId === request.user.id)
      : null;
    if (!thread) {
      thread = {
        id: `support-${crypto.randomUUID()}`,
        userId: request.user.id,
        userName: request.user.name,
        userRole: request.user.role,
        caseId: `CASE-${Date.now().toString().slice(-6)}`,
        status: 'OPEN',
        assignedTo: 'CUSTOMER_CARE',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: []
      };
      store.supportThreads.unshift(thread);
    }

    const userMessage = {
      id: crypto.randomUUID(),
      sender: 'USER',
      text: message,
      createdAt: new Date().toISOString()
    };
    if (thread.status === 'RESOLVED') thread.status = 'OPEN';
    thread.messages = [...(thread.messages || []), userMessage];

    const reply = buildSupportBotReply(message);
    if (reply.escalated || thread.status === 'ESCALATED') {
      thread.status = 'ESCALATED';
      thread.assignedTo = 'CUSTOMER_CARE';
      thread.escalatedAt = new Date().toISOString();
    }
    const botMessage = {
      id: crypto.randomUUID(),
      sender: 'BOT',
      text: reply.text,
      createdAt: new Date().toISOString(),
      escalated: reply.escalated
    };
    thread.messages = [...thread.messages, botMessage];
    thread.updatedAt = botMessage.createdAt;
    writeStore();

    return response.json({ thread: { ...thread, messages: thread.messages.slice(-12) }, reply: botMessage });
  }

  if (action === 'reply') {
    const sendReply = () => {
      const text = cleanText(request.body.text, 2000);
      if (!text) return response.status(400).json({ error: 'Write a reply before sending.' });
      const threadId = cleanText(request.body.threadId, 128);
      const thread = store.supportThreads.find(item => item.id === threadId);
      if (!thread) return response.status(404).json({ error: 'Support case not found.' });

      const isOwnerReply = isSuperAdmin(request.user);
      const reply = {
        id: crypto.randomUUID(),
        sender: isOwnerReply ? 'SUPER_ADMIN' : 'CUSTOMER_CARE',
        senderName: isOwnerReply ? 'Super Admin' : request.user.name,
        text,
        createdAt: new Date().toISOString()
      };
      thread.messages = [...(thread.messages || []), reply];
      thread.status = 'IN_PROGRESS';
      thread.assignedTo = isOwnerReply ? 'SUPER_ADMIN' : request.user.email;
      thread.updatedAt = reply.createdAt;
      delete thread.resolvedAt;
      writeStore();
      return response.json({ thread: { ...thread, messages: thread.messages.slice(-12) } });
    };

    if (request.user.role === 'CUSTOMER_CARE') return sendReply();
    if (isSuperAdmin(request.user)) return requireSuperAdmin(request, response, sendReply);
    return response.status(403).json({ error: 'Only Customer Care or a verified Super Admin can reply to support cases.' });
  }

  return next();
});

app.patch('/api/super-admin/customer-care', requireUser, (request, response) => {
  const updateStatus = () => {
    const threadId = cleanText(request.body.threadId, 128);
    const status = cleanText(request.body.status, 20);
    if (!['OPEN', 'IN_PROGRESS', 'RESOLVED'].includes(status)) {
      return response.status(400).json({ error: 'The support case status is invalid.' });
    }
    const thread = store.supportThreads.find(item => item.id === threadId);
    if (!thread) return response.status(404).json({ error: 'Support case not found.' });

    thread.status = status;
    thread.updatedAt = new Date().toISOString();
    if (status === 'RESOLVED') thread.resolvedAt = thread.updatedAt;
    else delete thread.resolvedAt;
    writeStore();
    return response.json({ thread: { ...thread, messages: (thread.messages || []).slice(-12) } });
  };

  if (request.user.role === 'CUSTOMER_CARE') return updateStatus();
  if (isSuperAdmin(request.user)) return requireSuperAdmin(request, response, updateStatus);
  return response.status(403).json({ error: 'Only Customer Care or a verified Super Admin can update support cases.' });
});

app.post('/api/super-admin/customer-care', requireUser, requireSuperAdmin, rateLimit({ limit: 8 }), (request, response) => {
  const name = cleanText(request.body.name, 100) || 'Customer Care';
  const email = cleanText(request.body.email, 254).toLowerCase();
  const password = request.body.password;

  if (!validEmail(email)) {
    return response.status(400).json({ error: 'Enter a valid email address for the Customer Care account.' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return response.status(400).json({ error: 'Choose a temporary password with at least 8 characters.' });
  }
  if (store.users.some(user => user.email === email)) {
    return response.status(409).json({ error: 'An account already exists for that email.' });
  }

  const user = {
    id: crypto.randomUUID(),
    name,
    email,
    ...passwordHash(password),
    role: 'CUSTOMER_CARE',
    orgName: 'Customer Care',
    ownerAdminId: request.user.id,
    status: 'ACTIVE',
    createdAt: new Date().toISOString()
  };

  store.users.push(user);
  writeStore();
  return response.status(201).json({ user: publicUser(user) });
});

app.get('/api/stops', requireUser, (request, response) => {
  const stops = store.stops.filter(stop =>
    request.user.role === 'ADMIN'
      ? stop.ownerAdminId === request.user.id
      : stop.assignedDriverId === request.user.id
  );
  return response.json({ stops });
});

app.post('/api/stops/:id/history-rider', requireUser, requireAdmin, rateLimit({ limit: 20 }), async (request, response) => {
  const stop = store.stops.find(item => item.id === request.params.id);
  const riderId = typeof request.body?.riderId === 'string' ? request.body.riderId.trim() : '';
  const rider = store.users.find(user =>
    user.id === riderId && user.role === 'DRIVER' && user.ownerAdminId === request.user.id
  );
  let hasActiveAssignment = store.deliveryAssignments.some(assignment =>
    assignment.deliveryId === stop?.id && assignment.status === 'ACTIVE'
  );
  if (stop && request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(`
        SELECT EXISTS (
          SELECT 1 FROM delivery_assignments
          WHERE delivery_id = $1 AND status = 'ACTIVE'
        ) AS has_active_assignment
      `, [stop.id]);
      hasActiveAssignment = hasActiveAssignment || rows[0]?.has_active_assignment === true;
    } catch (error) {
      console.error('Could not verify a historical rider link against dispatch assignments:', error);
      return response.status(503).json({ error: 'The current rider assignment could not be verified.' });
    }
  }
  const validationError = getHistoricalRiderLinkError(
    stop,
    rider,
    request.user.id,
    hasActiveAssignment
  );
  if (validationError) return response.status(validationError.status).json({ error: validationError.error });

  const linkedAt = new Date().toISOString();
  stop.lastAssignedDriverId = rider.id;
  stop.historicalRiderLinkedAt = linkedAt;
  stop.historicalRiderLinkedBy = request.user.id;
  writeStore();
  return response.json({ stop });
});

app.get('/api/dispatch/map-riders', requireUser, requireAdmin, rateLimit({ windowMs: 60_000, limit: 60 }), async (request, response) => {
  const now = Date.now();
  const visibleRiders = new Map();
  if (request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(AUTHORIZED_MAP_RIDERS_SQL, [request.user.id]);
      for (const row of rows) {
        const rider = store.users.find(user => user.id === row.rider_id && user.role === 'DRIVER');
        if (!rider || !validCoordinates(Number(row.lat), Number(row.lng))) continue;
        const locationUpdatedAt = new Date(row.location_updated_at).toISOString();
        const locationIsFresh = now - new Date(locationUpdatedAt).getTime() < 90_000;
        visibleRiders.set(rider.id, {
          id: rider.id,
          name: rider.name,
          vehicle: rider.vehicle || '',
          lat: Number(row.lat),
          lng: Number(row.lng),
          heading: Number.isFinite(rider.heading) ? rider.heading : null,
          locationUpdatedAt,
          isTracking: locationIsFresh,
          isAvailable: row.is_available === true && locationIsFresh,
          deliveryId: row.delivery_id,
          dispatchStatus: row.dispatch_status,
          assigned: row.assigned === true
        });
      }
    } catch (error) {
      console.error('Could not load authorized dispatch map riders:', error);
      return response.status(503).json({ error: 'Rider map locations are temporarily unavailable.' });
    }
  } else {
    const activeStatus = new Set([
      'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP',
      'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION'
    ]);
    const activeDeliveryByRider = new Map(store.stops
      .filter(stop => stop.ownerAdminId === request.user.id
        && activeStatus.has(stop.dispatchStatus)
        && stop.assignedDriverId)
      .map(stop => [stop.assignedDriverId, stop]));
    const busyRiderIds = new Set(store.stops
      .filter(stop => activeStatus.has(stop.dispatchStatus) && stop.assignedDriverId)
      .map(stop => stop.assignedDriverId));
    for (const rider of store.users) {
      if (rider.role !== 'DRIVER' || rider.status !== 'ACTIVE'
        || rider.driverProfileComplete === false
        || rider.ownerAdminId !== request.user.id
        || rider.isAvailable !== true || rider.isTracking !== true
        || busyRiderIds.has(rider.id) || !validCoordinates(rider.lat, rider.lng)) continue;
      const locationUpdatedAt = new Date(rider.locationUpdatedAt || '').getTime();
      if (!Number.isFinite(locationUpdatedAt) || now - locationUpdatedAt >= 90_000) continue;
      visibleRiders.set(rider.id, {
        id: rider.id,
        name: rider.name,
        vehicle: rider.vehicle || '',
        lat: rider.lat,
        lng: rider.lng,
        locationUpdatedAt: rider.locationUpdatedAt,
        isTracking: true,
        isAvailable: true,
        deliveryId: null,
        dispatchStatus: null,
        assigned: false
      });
    }
    const pendingOffers = store.deliveryOffers.filter(offer =>
      offer.ownerAdminId === request.user.id
      && offer.status === 'OPEN'
      && (offer.expiresAt == null || new Date(offer.expiresAt).getTime() > now)
    );
    for (const offer of pendingOffers) {
      const stop = store.stops.find(item =>
        item.id === offer.stopId && item.ownerAdminId === request.user.id
      );
      if (!stop) continue;
      for (const riderId of offer.riderIds) {
        if (offer.rejectedByIds.includes(riderId)
          || activeDeliveryByRider.has(riderId)
          || !isRiderOfferUnexpired(offer, riderId, now)) continue;
        const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
        if (!rider || rider.status !== 'ACTIVE' || rider.isAvailable !== true
          || rider.isTracking !== true || !validCoordinates(rider.lat, rider.lng)) continue;
        const updatedAt = new Date(rider.locationUpdatedAt || '').getTime();
        if (!Number.isFinite(updatedAt) || now - updatedAt >= 90_000) continue;
        if (!visibleRiders.has(rider.id)) {
          visibleRiders.set(rider.id, {
            id: rider.id,
            name: rider.name,
            vehicle: rider.vehicle || '',
            lat: rider.lat,
            lng: rider.lng,
            locationUpdatedAt: rider.locationUpdatedAt,
            isTracking: true,
            isAvailable: true,
            deliveryId: stop.id,
            dispatchStatus: stop.dispatchStatus || 'FINDING_RIDER',
            assigned: false
          });
        }
      }
    }
    for (const [riderId, stop] of activeDeliveryByRider) {
      const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
      if (!rider || rider.isTracking !== true || !validCoordinates(rider.lat, rider.lng)) continue;
      const updatedAt = new Date(rider.locationUpdatedAt || '').getTime();
      if (!Number.isFinite(updatedAt)) continue;
      visibleRiders.set(rider.id, {
        id: rider.id,
        name: rider.name,
        vehicle: rider.vehicle || '',
        lat: rider.lat,
        lng: rider.lng,
        locationUpdatedAt: rider.locationUpdatedAt,
        isTracking: now - updatedAt < 90_000,
        isAvailable: rider.isAvailable === true && now - updatedAt < 90_000,
        deliveryId: stop.id,
        dispatchStatus: stop.dispatchStatus,
        assigned: true
      });
    }
  }
  response.setHeader('Cache-Control', 'private, no-store');
  const riders = [...visibleRiders.values()].map(rider => ({
    ...rider,
    zone: store.users.find(user => user.id === rider.id)?.zone || ''
  }));
  return response.json({ riders });
});

app.get('/api/marketplace/drivers', requireUser, requireAdmin, rateLimit({ limit: 60 }), async (request, response) => {
  const queryPoint = (latKey, lngKey) => {
    const latValue = request.query[latKey];
    const lngValue = request.query[lngKey];
    if (latValue === undefined && lngValue === undefined) return null;
    const point = { lat: Number(latValue), lng: Number(lngValue) };
    return validCoordinates(point.lat, point.lng) ? point : false;
  };
  const businessOrigin = queryPoint('businessLat', 'businessLng');
  const pickup = queryPoint(
    request.query.pickupLat === undefined ? 'lat' : 'pickupLat',
    request.query.pickupLng === undefined ? 'lng' : 'pickupLng'
  );
  if (businessOrigin === false || pickup === false) {
    return response.status(400).json({ error: 'The driver search coordinates are invalid.' });
  }
  if (!businessOrigin && !pickup) {
    return response.status(400).json({ error: 'Set a business origin or delivery pickup before searching for drivers.' });
  }
  const searchPoints = [businessOrigin, pickup].filter(Boolean);
  let pickupRadiusKm;
  try {
    pickupRadiusKm = await getBusinessPickupRadiusKm(request.user.id, request);
  } catch (error) {
    console.error('Could not load pickup radius for marketplace search:', error);
    return response.status(503).json({ error: 'Rider search settings are temporarily unavailable.' });
  }
  const now = Date.now();
  let candidates;
  if (request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(PUBLIC_MARKETPLACE_DRIVERS_SQL, [
        businessOrigin?.lat ?? 0,
        businessOrigin?.lng ?? 0,
        pickup?.lat ?? 0,
        pickup?.lng ?? 0,
        Boolean(businessOrigin && !pickup),
        Boolean(pickup),
        pickupRadiusKm
      ]);
      candidates = rows;
    } catch (error) {
      console.error('Could not search public driver marketplace:', error);
      return response.status(503).json({ error: 'The public driver marketplace is temporarily unavailable.' });
    }
  } else {
    candidates = store.users.filter(driver => {
      if (driver.role !== 'DRIVER' || driver.status !== 'ACTIVE'
        || driver.driverProfileComplete === false
        || driver.isTracking !== true || !validCoordinates(driver.lat, driver.lng)) return false;
      const activeStops = getActiveStoreDeliveriesForRider(driver.id);
      if (driver.isAvailable !== true && activeStops.length === 0) return false;
      const updatedAt = new Date(driver.locationUpdatedAt || '').getTime();
      if (!Number.isFinite(updatedAt) || now - updatedAt >= 90_000) return false;
      const targetPickup = pickup || businessOrigin;
      const distanceKm = distanceInKilometers(targetPickup, driver);
      const routeDistanceKm = distanceToActiveRiderRouteKm({
        pickup: targetPickup,
        riderLocation: { lat: driver.lat, lng: driver.lng },
        activeStops
      });
      return activeStops.length > 0
        || distanceKm <= pickupRadiusKm
        || routeDistanceKm <= pickupRadiusKm;
    }).map(driver => ({
      rider_id: driver.id,
      name: driver.name,
      vehicle: driver.vehicle || '',
      vehicle_type: driver.vehicleType || null,
      is_available: driver.isAvailable === true,
      zone: driver.zone || '',
      lat: driver.lat,
      lng: driver.lng,
      location_updated_at: driver.locationUpdatedAt,
      distance_km: Math.min(...searchPoints.map(point => distanceInKilometers(point, driver))),
      active_delivery_count: getActiveStoreDeliveriesForRider(driver.id).length,
      pending_offer_count: getPendingStoreOfferCount(driver.id)
    }));
  }
  const searchPickup = pickup || businessOrigin;
  const safeDrivers = candidates.flatMap(driver => {
    const activeStops = getActiveStoreDeliveriesForRider(driver.rider_id);
    const routeDistanceKm = distanceToActiveRiderRouteKm({
      pickup: searchPickup,
      riderLocation: { lat: Number(driver.lat), lng: Number(driver.lng) },
      activeStops
    });
    const directDistanceKm = Number(driver.distance_km);
    if (!isRiderWithinDispatchSearchRadius({
      directDistanceKm,
      routeDistanceKm,
      pickupRadiusKm,
      activeDeliveryCount: Number(driver.active_delivery_count) || 0
    })) return [];
    const distanceKm = Math.min(directDistanceKm, routeDistanceKm);
    return [{
      id: driver.rider_id,
      name: driver.name || 'DropLag driver',
      vehicle: driver.vehicle || driver.vehicle_type || '',
      vehicleType: driver.vehicle_type || '',
      zone: driver.zone || '',
      isAvailable: driver.is_available === true,
      activeDeliveryCount: Number(driver.active_delivery_count) || 0,
      pendingOfferCount: Number(driver.pending_offer_count) || 0,
      lat: Number(driver.lat),
      lng: Number(driver.lng),
      locationUpdatedAt: new Date(driver.location_updated_at).toISOString(),
      distanceKm: Number(distanceKm.toFixed(2)),
      etaMinutes: Math.max(1, Math.ceil(distanceKm / 20 * 60))
    }];
  });
  response.setHeader('Cache-Control', 'private, no-store');
  return response.json({ drivers: safeDrivers });
});

app.get('/api/geocode/search', rateLimit({ limit: 30 }), async (request, response) => {
  const { q } = request.query;
  const lat = request.query.lat === undefined ? undefined : Number(request.query.lat);
  const lng = request.query.lon === undefined ? undefined : Number(request.query.lon);
  if (typeof q !== 'string' || q.trim().length < 2) {
    return response.status(400).json({ error: 'Enter at least two characters to search for an address.' });
  }
  if ((lat !== undefined || lng !== undefined) && !validCoordinates(lat, lng)) {
    return response.status(400).json({ error: 'The address search location is invalid.' });
  }
  const geoapifyApiKey = String(process.env.GEOAPIFY_API_KEY || '').trim();
  const baseUrl = resolvePhotonBaseUrl(process.env.PHOTON_BASE_URL);
  const provider = geoapifyApiKey ? 'geoapify' : 'photon';
  try {
    const features = geoapifyApiKey
      ? await searchGeoapify({ apiKey: geoapifyApiKey, query: q, lat, lng })
      : await searchPhoton({ baseUrl, query: q, lat, lng });
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ features, provider });
  } catch (error) {
    console.error('Address search provider failed:', error.message);
    return response.status(502).json({ error: 'Address suggestions are temporarily unavailable.' });
  }
});

app.get('/api/geocode/reverse', rateLimit({ limit: 20 }), async (request, response) => {
  const lat = Number(request.query.lat);
  const lng = Number(request.query.lon);
  if (!validCoordinates(lat, lng)) {
    return response.status(400).json({ error: 'The reverse-geocoding coordinates are invalid.' });
  }
  const geoapifyApiKey = String(process.env.GEOAPIFY_API_KEY || '').trim();
  const baseUrl = resolvePhotonBaseUrl(process.env.PHOTON_BASE_URL);
  const provider = geoapifyApiKey ? 'geoapify' : 'photon';
  try {
    const features = geoapifyApiKey
      ? await searchGeoapify({ apiKey: geoapifyApiKey, lat, lng, reverse: true })
      : await searchPhoton({ baseUrl, lat, lng, reverse: true });
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ features, provider });
  } catch (error) {
    console.error('Reverse-geocoding provider failed:', error.message);
    return response.status(502).json({ error: 'Reverse geocoding is temporarily unavailable.' });
  }
});

app.get('/api/routing/route', requireUser, rateLimit({ limit: 30 }), async (request, response) => {
  const from = { lat: Number(request.query.fromLat), lng: Number(request.query.fromLng) };
  const to = { lat: Number(request.query.toLat), lng: Number(request.query.toLng) };
  if (!validCoordinates(from.lat, from.lng) || !validCoordinates(to.lat, to.lng)) {
    return response.status(400).json({ error: 'The route coordinates are invalid.' });
  }
  const routingBaseUrl = process.env.VALHALLA_BASE_URL || '';
  const routingProfile = process.env.VALHALLA_PROFILE || 'auto';
  if (!['auto', 'car', 'driving', 'bicycle', 'cycling', 'pedestrian', 'walking', 'motorcycle'].includes(routingProfile)) {
    return response.status(503).json({ error: 'The routing profile is not configured correctly on this server.' });
  }
  try {
    const route = await getRoadRoute({
      apiKey: process.env.GEOAPIFY_API_KEY,
      baseUrl: routingBaseUrl,
      profile: routingProfile,
      from,
      to
    });
    if (route.mode !== 'road') {
      console.warn('Using an explicitly labelled straight-line route fallback.');
    }
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json(route);
  } catch (error) {
    if (error instanceof TypeError) return response.status(400).json({ error: error.message });
    console.error('Road routing failed:', error.message);
    return response.status(503).json({ error: 'Route calculation is temporarily unavailable.' });
  }
});

const ROUTE_SEQUENCE_ACTIVE_STATUSES = new Set([
  'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP',
  'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION'
]);
const ROUTE_SEQUENCE_TERMINAL_STATUSES = new Set([
  'DELIVERED', 'FAILED', 'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED'
]);

function isPendingRouteStop(stop, riderId) {
  const status = String(dispatchStatusFromStop(stop) || stop.status || '').toUpperCase();
  return stop.assignedDriverId === riderId
    && !ROUTE_SEQUENCE_TERMINAL_STATUSES.has(status)
    && (!status || ROUTE_SEQUENCE_ACTIVE_STATUSES.has(status)
      || ['PENDING', 'IN_PROGRESS', 'ASSIGNED'].includes(status));
}

function emitRouteUpdated(riderId, stops, updatedAt) {
  for (const businessId of new Set(stops.map(stop => stop.ownerAdminId).filter(Boolean))) {
    notifyRealtimeRoom(`business:${businessId}`, 'dispatch:route-updated', { riderId, updatedAt });
  }
  notifyRealtimeRoom(`user:${riderId}`, 'dispatch:route-updated', { riderId, updatedAt });
}

function markRouteSequenceUnavailable(riderId, reason) {
  const updatedAt = new Date().toISOString();
  store.stops = store.stops.map(stop =>
    isPendingRouteStop(stop, riderId)
      ? {
        ...stop,
        routeSequenceStatus: 'UNAVAILABLE',
        routeSequenceError: reason,
        routeSequenceUpdatedAt: updatedAt,
        routeLegGeometry: null
      }
      : stop
  );
  const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
  if (rider) rider.routeSequenceError = reason;
  const riderStops = store.stops.filter(stop => stop.assignedDriverId === riderId);
  writeStore();
  emitRouteUpdated(riderId, riderStops, updatedAt);
}

async function getFreshRiderLocation(riderId, request) {
  if (request.dispatchSchemaReady) {
    const { rows } = await databaseRequestClient.query(`
      SELECT latitude AS lat, longitude AS lng, recorded_at
      FROM rider_current_locations
      WHERE rider_id = $1 AND sharing_enabled = TRUE
        AND recorded_at > NOW() - INTERVAL '90 seconds'
    `, [riderId]);
    if (!rows.length) return null;
    return { lat: Number(rows[0].lat), lng: Number(rows[0].lng) };
  }
  const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
  const updatedAt = new Date(rider?.locationUpdatedAt || '').getTime();
  if (!rider?.isTracking || !validCoordinates(rider.lat, rider.lng)
    || !Number.isFinite(updatedAt) || Date.now() - updatedAt >= 90_000) return null;
  return { lat: rider.lat, lng: rider.lng };
}

async function updateDriverRouteSequence(riderId, request, {
  ownerAdminId = null,
  preserveSequence = false
} = {}) {
  const routeStops = store.stops.filter(stop =>
    isPendingRouteStop(stop, riderId)
    && (!ownerAdminId || stop.ownerAdminId === ownerAdminId)
  );
  if (!routeStops.length) return { stops: [], totalDistanceKm: 0, totalDurationMinutes: 0 };
  const origin = await getFreshRiderLocation(riderId, request);
  if (!origin) {
    const error = new Error('A fresh rider GPS location is required to sequence this route.');
    error.status = 409;
    throw error;
  }
  const routingBaseUrl = process.env.VALHALLA_BASE_URL || '';
  if (!routingBaseUrl) {
    const error = new Error('Road routing is not configured; no stop sequence was changed.');
    error.status = 503;
    throw error;
  }
  const routingProfile = process.env.VALHALLA_PROFILE || 'auto';
  if (!['auto', 'car', 'driving', 'bicycle', 'cycling', 'pedestrian', 'walking', 'motorcycle'].includes(routingProfile)) {
    const error = new Error('The road-routing profile is not configured correctly.');
    error.status = 503;
    throw error;
  }

  const result = await sequenceStopsByRoad({
    origin,
    stops: routeStops,
    routeMatrixProvider: async (sources, destinations) => getRoadRouteMatrix({
      baseUrl: routingBaseUrl,
      profile: routingProfile,
      sources,
      destinations
    }),
    routeProvider: async (from, to) => getRoadRoute({
      baseUrl: routingBaseUrl,
      profile: routingProfile,
      from,
      to
    })
  });

  const routeHistory = store.stops.filter(stop =>
    (stop.assignedDriverId === riderId || stop.lastAssignedDriverId === riderId)
    && (ownerAdminId === null || stop.ownerAdminId === ownerAdminId)
  );
  const hasCompletedSequence = routeHistory.some(stop =>
    ROUTE_SEQUENCE_TERMINAL_STATUSES.has(String(dispatchStatusFromStop(stop) || stop.status || '').toUpperCase())
    && Number.isInteger(stop.routeSequence)
    && stop.routeSequence > 0
  );
  const keepHistoricalNumbers = preserveSequence || hasCompletedSequence;
  const sequenceCounts = new Map();
  for (const sequence of routeHistory.map(stop => stop.routeSequence)
    .filter(sequence => Number.isInteger(sequence) && sequence > 0)) {
    sequenceCounts.set(sequence, (sequenceCounts.get(sequence) || 0) + 1);
  }
  const usedSequenceNumbers = new Set(routeHistory
    .map(stop => stop.routeSequence)
    .filter(sequence => Number.isInteger(sequence) && sequence > 0));
  const claimedSequenceNumbers = new Set(routeHistory
    .filter(stop => ROUTE_SEQUENCE_TERMINAL_STATUSES.has(
      String(dispatchStatusFromStop(stop) || stop.status || '').toUpperCase()
    ))
    .map(stop => stop.routeSequence)
    .filter(sequence => Number.isInteger(sequence) && sequence > 0));
  let nextSequence = Math.max(0, ...usedSequenceNumbers);
  const routePlanId = crypto.randomUUID();
  const routeUpdatedAt = new Date().toISOString();
  const updates = new Map();
  result.ordered.forEach(({ stop, leg }, index) => {
    let routeSequence;
    if (keepHistoricalNumbers
      && Number.isInteger(stop.routeSequence)
      && stop.routeSequence > 0
      && sequenceCounts.get(stop.routeSequence) === 1
      && !claimedSequenceNumbers.has(stop.routeSequence)) {
      routeSequence = stop.routeSequence;
    } else if (keepHistoricalNumbers) {
      do {
        nextSequence += 1;
      } while (usedSequenceNumbers.has(nextSequence) || claimedSequenceNumbers.has(nextSequence));
      routeSequence = nextSequence;
      usedSequenceNumbers.add(routeSequence);
    } else {
      routeSequence = index + 1;
    }
    updates.set(stop.id, {
      routeSequence,
      routeOrder: index + 1,
      routePlanId,
      routeSequenceStatus: 'READY',
      routeSequenceError: '',
      routeSequenceUpdatedAt: routeUpdatedAt,
      routeStartLocation: keepHistoricalNumbers ? stop.routeStartLocation || origin : origin,
      routeCurrentOrigin: origin,
      routeLegGeometry: leg.geometry,
      routeDistanceKm: leg.distanceKm,
      routeDurationMinutes: leg.durationMinutes
    });
  });
  store.stops = store.stops.map(stop => {
    const update = updates.get(stop.id);
    if (!update) return stop;
    const isCompleted = ROUTE_SEQUENCE_TERMINAL_STATUSES.has(
      String(dispatchStatusFromStop(stop) || stop.status || '').toUpperCase()
    );
    return isCompleted
      ? stop
      : { ...stop, ...update };
  });

  const sequencedStops = result.ordered.map(({ stop }) =>
    store.stops.find(item => item.id === stop.id)
  );
  const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
  if (rider) {
    rider.routeSequenceUpdatedAt = routeUpdatedAt;
    rider.routeSequenceError = '';
  }
  writeStore();
  emitRouteUpdated(riderId, sequencedStops, routeUpdatedAt);
  return {
    stops: sequencedStops,
    totalDistanceKm: result.totalDistanceKm,
    totalDurationMinutes: result.totalDurationMinutes,
    routePlanId,
    updatedAt: routeUpdatedAt
  };
}

app.post('/api/stops/route-sequence/:driverId', requireUser, rateLimit({ windowMs: 60_000, limit: 5 }), async (request, response) => {
  const { driverId } = request.params;
  const isDriverSelf = request.user.role === 'DRIVER' && request.user.id === driverId;
  const isBusinessOwner = request.user.role === 'ADMIN'
    && store.users.some(user =>
      user.id === driverId && user.role === 'DRIVER' && user.ownerAdminId === request.user.id
    );
  if (!isDriverSelf && !isBusinessOwner) {
    return response.status(403).json({ error: 'You are not authorized to sequence this rider route.' });
  }
  try {
    const route = await updateDriverRouteSequence(driverId, request, {
      ownerAdminId: isBusinessOwner ? request.user.id : null
    });
    return response.json(route);
  } catch (error) {
    if (error.status) return response.status(error.status).json({ error: error.message });
    if (error instanceof TypeError) return response.status(400).json({ error: error.message });
    console.error('Could not sequence rider stops using road routes:', error);
    return response.status(503).json({ error: 'The route could not be sequenced because road routing is unavailable.' });
  }
});

app.get('/api/pricing/rules', requireUser, requireSuperAdmin, async (request, response) => {
  if (!request.dispatchSchemaReady) {
    return response.status(503).json({ error: 'Platform pricing is unavailable until the marketplace migration is applied.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT version, currency, base_fee, per_kilometre, per_minute,
             additional_fee, updated_at
      FROM platform_pricing_rules
      WHERE rule_id = 1
    `);
    const row = rows[0];
    return response.json({ rules: row ? {
      version: row.version,
      currency: row.currency,
      baseFee: Number(row.base_fee),
      perKilometre: Number(row.per_kilometre),
      perMinute: Number(row.per_minute),
      additionalFee: Number(row.additional_fee),
      updatedAt: row.updated_at
    } : null });
  } catch (error) {
    console.error('Could not load platform pricing rules:', error);
    return response.status(503).json({ error: 'Platform pricing rules could not be loaded.' });
  }
});

app.put('/api/pricing/rules', requireUser, requireSuperAdmin, async (request, response) => {
  const rules = {
    currency: cleanText(request.body.currency, 3).toUpperCase(),
    baseFee: request.body.baseFee,
    perKilometre: request.body.perKilometre,
    perMinute: request.body.perMinute,
    additionalFee: request.body.additionalFee
  };
  if (!validatePricingRules(rules)) {
    return response.status(400).json({
      error: 'Enter a three-letter currency and non-negative pricing amounts up to 1,000,000.'
    });
  }
  if (!request.dispatchSchemaReady) {
    return response.status(503).json({ error: 'Platform pricing is unavailable until the marketplace migration is applied.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO platform_pricing_rules
        (rule_id, version, currency, base_fee, per_kilometre, per_minute, additional_fee, updated_by)
      VALUES (1, 1, $1, $2, $3, $4, $5, $6)
      ON CONFLICT (rule_id)
      DO UPDATE SET version = platform_pricing_rules.version + 1,
        currency = EXCLUDED.currency, base_fee = EXCLUDED.base_fee,
        per_kilometre = EXCLUDED.per_kilometre, per_minute = EXCLUDED.per_minute,
        additional_fee = EXCLUDED.additional_fee, updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
      RETURNING version, currency, base_fee, per_kilometre, per_minute,
                additional_fee, updated_at
    `, [
      rules.currency, rules.baseFee, rules.perKilometre, rules.perMinute,
      rules.additionalFee, request.user.id
    ]);
    const row = rows[0];
    return response.json({ rules: {
      version: row.version,
      currency: row.currency,
      baseFee: Number(row.base_fee),
      perKilometre: Number(row.per_kilometre),
      perMinute: Number(row.per_minute),
      additionalFee: Number(row.additional_fee),
      updatedAt: row.updated_at
    } });
  } catch (error) {
    console.error('Could not update platform pricing rules:', error);
    return response.status(503).json({ error: 'Platform pricing rules could not be saved.' });
  }
});

app.get('/api/ride-pricing/rules', requireUser, requireSuperAdmin, async (request, response) => {
  if (!request.passengerTripSchemaReady) {
    return response.status(503).json({ error: 'Passenger ride pricing is unavailable until the passenger trip migrations are applied.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT version, currency, base_fee, per_kilometre, per_minute,
             additional_fee, is_enabled, updated_at
      FROM passenger_ride_pricing_rules
      WHERE rule_id = 1
    `);
    const row = rows[0];
    return response.json({ rules: row ? {
      version: row.version,
      currency: row.currency,
      baseFee: Number(row.base_fee),
      perKilometre: Number(row.per_kilometre),
      perMinute: Number(row.per_minute),
      additionalFee: Number(row.additional_fee),
      isEnabled: row.is_enabled,
      updatedAt: row.updated_at
    } : null });
  } catch (error) {
    console.error('Could not load passenger ride pricing rules:', error);
    return response.status(503).json({ error: 'Passenger ride pricing rules could not be loaded.' });
  }
});

app.put('/api/ride-pricing/rules', requireUser, requireSuperAdmin, async (request, response) => {
  const rules = {
    currency: cleanText(request.body.currency, 3).toUpperCase(),
    baseFee: request.body.baseFee,
    perKilometre: request.body.perKilometre,
    perMinute: request.body.perMinute,
    additionalFee: request.body.additionalFee
  };
  if (!validatePricingRules(rules) || typeof request.body.isEnabled !== 'boolean') {
    return response.status(400).json({
      error: 'Enter a three-letter currency, non-negative ride pricing amounts up to 1,000,000, and an enabled setting.'
    });
  }
  if (!request.passengerTripSchemaReady) {
    return response.status(503).json({ error: 'Passenger ride pricing is unavailable until the passenger trip migrations are applied.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO passenger_ride_pricing_rules
        (rule_id, version, currency, base_fee, per_kilometre, per_minute,
         additional_fee, is_enabled, updated_by)
      VALUES (1, 1, $1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (rule_id)
      DO UPDATE SET version = passenger_ride_pricing_rules.version + 1,
        currency = EXCLUDED.currency, base_fee = EXCLUDED.base_fee,
        per_kilometre = EXCLUDED.per_kilometre, per_minute = EXCLUDED.per_minute,
        additional_fee = EXCLUDED.additional_fee, is_enabled = EXCLUDED.is_enabled,
        updated_by = EXCLUDED.updated_by, updated_at = NOW()
      RETURNING version, currency, base_fee, per_kilometre, per_minute,
                additional_fee, is_enabled, updated_at
    `, [
      rules.currency, rules.baseFee, rules.perKilometre, rules.perMinute,
      rules.additionalFee, request.body.isEnabled, request.user.id
    ]);
    const row = rows[0];
    return response.json({ rules: {
      version: row.version,
      currency: row.currency,
      baseFee: Number(row.base_fee),
      perKilometre: Number(row.per_kilometre),
      perMinute: Number(row.per_minute),
      additionalFee: Number(row.additional_fee),
      isEnabled: row.is_enabled,
      updatedAt: row.updated_at
    } });
  } catch (error) {
    console.error('Could not update passenger ride pricing rules:', error);
    return response.status(503).json({ error: 'Passenger ride pricing rules could not be saved.' });
  }
});

app.post('/api/pricing/estimate', requireUser, requireAdmin, rateLimit({ limit: 30 }), async (request, response) => {
  const from = request.body?.from;
  const to = request.body?.to;
  if (!validCoordinates(from?.lat, from?.lng) || !validCoordinates(to?.lat, to?.lng)) {
    return response.status(400).json({ error: 'Select pickup and destination from the address suggestions.' });
  }
  if (!request.dispatchSchemaReady) {
    return response.status(503).json({ error: 'Automated pricing is not configured until the marketplace migration is applied.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT version, currency, base_fee, per_kilometre, per_minute, additional_fee
      FROM platform_pricing_rules
      WHERE rule_id = 1
    `);
    if (!rows.length) {
      return response.status(503).json({ error: 'The platform administrator has not configured delivery pricing yet.' });
    }
    const row = rows[0];
    const rules = {
      version: row.version,
      currency: row.currency,
      baseFee: Number(row.base_fee),
      perKilometre: Number(row.per_kilometre),
      perMinute: Number(row.per_minute),
      additionalFee: Number(row.additional_fee)
    };
    const route = await getRoadRoute({
      baseUrl: process.env.VALHALLA_BASE_URL || '',
      profile: process.env.VALHALLA_PROFILE || 'auto',
      from,
      to
    });
    const price = estimateDeliveryPrice({
      distanceKm: route.distanceKm,
      durationMinutes: route.durationMinutes,
      rules
    });
    const quote = {
      businessId: request.user.id,
      pickup: from,
      destination: to,
      distanceKm: route.distanceKm,
      durationMinutes: route.durationMinutes,
      price: price.amount,
      currency: price.currency,
      ruleVersion: price.ruleVersion,
      expiresAt: Date.now() + 10 * 60_000
    };
    return response.json({
      route,
      estimate: price,
      quoteToken: signPricingQuote(quote),
      expiresAt: new Date(quote.expiresAt).toISOString()
    });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return response.status(400).json({ error: error.message });
    }
    console.error('Could not calculate delivery price:', error);
    return response.status(503).json({ error: 'Price estimation is temporarily unavailable.' });
  }
});

    app.post('/api/passenger-trips/estimate', requirePassenger, rateLimit({ limit: 30 }), async (request, response) => {
      const from = request.body?.from;
      const to = request.body?.to;
      const pickupAddress = cleanText(request.body?.pickupAddress, 240);
      const destinationAddress = cleanText(request.body?.destinationAddress, 240);
      if (!validCoordinates(from?.lat, from?.lng) || !validCoordinates(to?.lat, to?.lng)
        || !pickupAddress || !destinationAddress) {
        return response.status(400).json({ error: 'Select pickup and destination from the address suggestions.' });
      }
      if (!request.passengerTripSchemaReady) {
        return response.status(503).json({ error: 'Passenger ride booking is unavailable until the passenger trip migrations are applied.' });
      }
      try {
        const { rows } = await databaseRequestClient.query(`
          SELECT version, currency, base_fee, per_kilometre, per_minute,
                 additional_fee, is_enabled
          FROM passenger_ride_pricing_rules
          WHERE rule_id = 1
        `);
        const row = rows[0];
        if (!row?.is_enabled) {
          return response.status(503).json({ error: 'Passenger ride pricing has not been configured and enabled yet.' });
        }
        const rules = {
          version: row.version,
          currency: row.currency,
          baseFee: Number(row.base_fee),
          perKilometre: Number(row.per_kilometre),
          perMinute: Number(row.per_minute),
          additionalFee: Number(row.additional_fee)
        };
        const route = await getRoadRoute({
          baseUrl: process.env.VALHALLA_BASE_URL || '',
          profile: process.env.VALHALLA_PROFILE || 'auto',
          from,
          to
        });
        const estimate = estimateDeliveryPrice({
          distanceKm: route.distanceKm,
          durationMinutes: route.durationMinutes,
          rules
        });
        const quote = {
          passengerId: request.user.id,
          pickupAddress,
          pickup: from,
          destinationAddress,
          destination: to,
          distanceKm: route.distanceKm,
          durationMinutes: route.durationMinutes,
          price: estimate.amount,
          currency: estimate.currency,
          ruleVersion: estimate.ruleVersion,
          vehicleClass: 'STANDARD',
          expiresAt: Date.now() + 10 * 60_000
        };
        return response.json({
          route,
          estimate,
          quoteToken: signPricingQuote(quote),
          expiresAt: new Date(quote.expiresAt).toISOString()
        });
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          return response.status(400).json({ error: error.message });
        }
        console.error('Could not calculate passenger ride fare:', error);
        return response.status(503).json({ error: 'Passenger ride fare estimation is temporarily unavailable.' });
      }
    });

    app.get('/api/passenger-trips', requirePassenger, async (request, response) => {
      if (!request.passengerTripSchemaReady) {
        return response.status(503).json({ error: 'Passenger trip history is unavailable until the passenger trip migrations are applied.' });
      }
      try {
        const { rows } = await databaseRequestClient.query(`
          SELECT ride_id, status, vehicle_class, passenger_count,
                 pickup_address, pickup_lat, pickup_lng, destination_address,
                 destination_lat, destination_lng, currency, estimated_fare,
                 requested_at, updated_at, driver_id
          FROM passenger_trips
          WHERE passenger_id = $1
          ORDER BY requested_at DESC
          LIMIT 20
        `, [request.user.id]);
        return response.json({ trips: rows });
      } catch (error) {
        console.error('Could not load passenger trip history:', error);
        return response.status(503).json({ error: 'Passenger trip history could not be loaded.' });
      }
    });

    app.post('/api/passenger-trips', requirePassenger, rateLimit({ limit: 10 }), async (request, response) => {
      if (!request.passengerTripSchemaReady) {
        return response.status(503).json({ error: 'Passenger ride booking is unavailable until the passenger trip migrations are applied.' });
      }
      const { from, to } = request.body || {};
      const pickupAddress = cleanText(request.body?.pickupAddress, 240);
      const destinationAddress = cleanText(request.body?.destinationAddress, 240);
      const idempotencyKey = cleanText(request.body?.idempotencyKey, 80);
      const quote = verifyPricingQuote(request.body?.quoteToken, request.user.id, 'passengerId');
      if (!quote || !pickupAddress || !destinationAddress
        || !validCoordinates(from?.lat, from?.lng) || !validCoordinates(to?.lat, to?.lng)
        || quote.vehicleClass !== 'STANDARD'
        || quote.pickupAddress !== pickupAddress || quote.destinationAddress !== destinationAddress
        || Number(quote.pickup?.lat) !== Number(from.lat) || Number(quote.pickup?.lng) !== Number(from.lng)
        || Number(quote.destination?.lat) !== Number(to.lat) || Number(quote.destination?.lng) !== Number(to.lng)
        || !/^[a-zA-Z0-9-]{16,80}$/.test(idempotencyKey)) {
        return response.status(400).json({ error: 'The fare quote is invalid or expired. Request a fresh estimate.' });
      }

      if (!databaseRequestClient) {
        return response.status(503).json({ error: 'Passenger ride booking requires the configured PostgreSQL database.' });
      }
      try {
        const { rows: duplicateRows } = await databaseRequestClient.query(`
          SELECT ride_id, status, pickup_address, pickup_lat, pickup_lng,
                 destination_address, destination_lat, destination_lng,
                 estimated_fare, currency
          FROM passenger_trips
          WHERE passenger_id = $1 AND idempotency_key = $2
        `, [request.user.id, idempotencyKey]);
        if (duplicateRows.length) {
          const existing = duplicateRows[0];
          const sameRequest = existing.pickup_address === pickupAddress
            && existing.destination_address === destinationAddress
            && Number(existing.pickup_lat) === Number(from.lat)
            && Number(existing.pickup_lng) === Number(from.lng)
            && Number(existing.destination_lat) === Number(to.lat)
            && Number(existing.destination_lng) === Number(to.lng)
            && Math.round(Number(existing.estimated_fare) * 100) === Math.round(quote.price * 100)
            && existing.currency === quote.currency;
          if (!sameRequest) {
            return response.status(409).json({ error: 'This request key was already used for a different ride.' });
          }
          return response.json({ trip: existing, duplicate: true });
        }
        const { rows: activeRows } = await databaseRequestClient.query(`
          SELECT ride_id FROM passenger_trips
          WHERE passenger_id = $1
            AND status IN (
              'REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED',
              'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'
            )
          LIMIT 1
        `, [request.user.id]);
        if (activeRows.length) {
          return response.status(409).json({ error: 'You already have an active ride request.' });
        }

        const rideId = crypto.randomUUID();
        const fareQuote = {
          distanceKm: quote.distanceKm,
          durationMinutes: quote.durationMinutes,
          ruleVersion: quote.ruleVersion,
          vehicleClass: quote.vehicleClass,
          expiresAt: quote.expiresAt
        };
        const { rows } = await databaseRequestClient.query(`
          INSERT INTO passenger_trips (
            ride_id, passenger_id, idempotency_key, status, vehicle_class,
            passenger_count, pickup_address, pickup_lat, pickup_lng,
            destination_address, destination_lat, destination_lng,
            currency, estimated_fare, fare_quote
          )
          VALUES ($1, $2, $3, 'REQUESTED', 'STANDARD', 1, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
          RETURNING ride_id, status, vehicle_class, passenger_count,
            pickup_address, pickup_lat, pickup_lng, destination_address,
            destination_lat, destination_lng, currency, estimated_fare,
            requested_at, updated_at, driver_id
        `, [
          rideId, request.user.id, idempotencyKey, pickupAddress, from.lat, from.lng,
          destinationAddress, to.lat, to.lng, quote.currency, quote.price,
          JSON.stringify(fareQuote)
        ]);
        const trip = rows[0];
        await databaseRequestClient.query(`
          INSERT INTO passenger_trip_events (ride_id, previous_status, new_status, actor_id)
          VALUES ($1, NULL, 'REQUESTED', $2)
        `, [rideId, request.user.id]);
        return response.status(201).json({ trip });
      } catch (error) {
        console.error('Could not create passenger trip request:', error);
        return response.status(503).json({ error: 'Your ride request could not be saved. Please try again.' });
      }
    });

    app.post('/api/passenger-trips/:id/cancel', requirePassenger, rateLimit({ limit: 20 }), async (request, response) => {
      if (!request.passengerTripSchemaReady) {
        return response.status(503).json({ error: 'Passenger trip cancellation is unavailable until the passenger trip migrations are applied.' });
      }
      const cancellationReason = cleanText(request.body?.reason, 240);
      try {
        const { rows } = await databaseRequestClient.query(`
          SELECT ride_id, status, vehicle_class, passenger_count,
                 pickup_address, pickup_lat, pickup_lng, destination_address,
                 destination_lat, destination_lng, currency, estimated_fare,
                 requested_at, updated_at, driver_id
          FROM passenger_trips
          WHERE ride_id = $1 AND passenger_id = $2
          FOR UPDATE
        `, [request.params.id, request.user.id]);
        const trip = rows[0];
        if (!trip) return response.status(404).json({ error: 'Ride request not found.' });
        if (trip.status === 'CANCELLED') return response.json({ trip });
        try {
          assertPassengerTripTransition(trip.status, 'CANCELLED');
        } catch (error) {
          return response.status(409).json({ error: error.message });
        }
        const { rows: updatedRows } = await databaseRequestClient.query(`
          UPDATE passenger_trips
          SET status = 'CANCELLED', cancelled_at = NOW(),
              cancellation_reason = NULLIF($2, ''), updated_at = NOW()
          WHERE ride_id = $1
          RETURNING ride_id, status, vehicle_class, passenger_count,
            pickup_address, pickup_lat, pickup_lng, destination_address,
            destination_lat, destination_lng, currency, estimated_fare,
            requested_at, updated_at, driver_id
        `, [trip.ride_id, cancellationReason]);
        await databaseRequestClient.query(`
          INSERT INTO passenger_trip_events (ride_id, previous_status, new_status, actor_id, details)
          VALUES ($1, $2, 'CANCELLED', $3, $4::jsonb)
        `, [trip.ride_id, trip.status, request.user.id, JSON.stringify({ reason: cancellationReason || null })]);
        return response.json({ trip: updatedRows[0] });
      } catch (error) {
        console.error('Could not cancel passenger trip:', error);
        return response.status(503).json({ error: 'The ride request could not be cancelled right now.' });
      }
    });
app.post('/api/stops/:id/offers', requireUser, requireAdmin, async (request, response) => {
  const stop = store.stops.find(item =>
    item.id === request.params.id && item.ownerAdminId === request.user.id
  );
  if (!stop) return response.status(404).json({ error: 'Delivery not found in your business.' });
  if (stop.assignedDriverId) return response.status(409).json({ error: 'This delivery already has an assigned rider.' });
  if (!stop.pickupAddress || !stop.address
    || !validCoordinates(stop.pickupLat, stop.pickupLng)
    || !validCoordinates(stop.lat, stop.lng)) {
    return response.status(400).json({
      error: 'Select exact pickup and delivery addresses from the map suggestions before finding a rider.'
    });
  }
  if (stop.deliveryVerificationRequired) {
    if (!request.deliveryVerificationReady || !databaseRequestClient) {
      return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });
    }
    try {
      if (!await hasCurrentDeliveryVerification(databaseRequestClient, stop)) {
        return response.status(409).json({ error: 'Generate a valid delivery verification code before finding a rider.' });
      }
    } catch (error) {
      console.error('Could not validate delivery verification before rider search:', error);
      return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });
    }
  }

  const now = Date.now();
  const rawBusinessOrigin = request.body.businessOrigin;
  let businessOrigin = null;
  if (rawBusinessOrigin !== undefined && rawBusinessOrigin !== null) {
    const point = {
      lat: Number(rawBusinessOrigin.lat),
      lng: Number(rawBusinessOrigin.lng)
    };
    if (!validCoordinates(point.lat, point.lng)) {
      return response.status(400).json({ error: 'The saved business search location is invalid.' });
    }
    businessOrigin = point;
  }
  const selectedRiderId = request.body.riderId === undefined
    ? null
    : cleanText(request.body.riderId, 128);
  if (request.body.riderId !== undefined && !selectedRiderId) {
    return response.status(400).json({ error: 'Select a valid available driver.' });
  }
  let pickupRadiusKm;
  try {
    pickupRadiusKm = await getBusinessPickupRadiusKm(request.user.id, request);
  } catch (error) {
    console.error('Could not load pickup radius for rider discovery:', error);
    return response.status(503).json({ error: 'Rider discovery settings are temporarily unavailable.' });
  }
  if (request.dispatchSchemaReady) {
    try {
      const client = databaseRequestClient;
      if (!client) throw new Error('The active dispatch transaction is unavailable.');
      await client.query('SAVEPOINT dispatch_offer_create');
      await syncDispatchDelivery(client, stop);
      await client.query(`
        UPDATE dispatch_offers
        SET status = 'EXPIRED'
        WHERE delivery_id = $1 AND status = 'PENDING' AND expires_at <= NOW()
      `, [stop.id]);
      const { rows: activeRows } = await client.query(`
        SELECT batch_id, COUNT(*)::integer AS rider_count
        FROM dispatch_offers
        WHERE delivery_id = $1 AND business_id = $2
          AND status = 'PENDING' AND (expires_at IS NULL OR expires_at > NOW())
        GROUP BY batch_id
        ORDER BY MAX(created_at) DESC
        LIMIT 1
      `, [stop.id, request.user.id]);
      const { rows: activeBatchOffers } = await client.query(`
        SELECT batch.batch_offer_id, COUNT(DISTINCT batch.rider_id)::integer AS rider_count
        FROM delivery_batch_offers AS batch
        JOIN delivery_batch_offer_items AS item
          ON item.batch_offer_id = batch.batch_offer_id
        WHERE item.delivery_id = $1 AND item.business_id = $2
          AND batch.status = 'PENDING' AND (batch.expires_at IS NULL OR batch.expires_at > NOW())
        GROUP BY batch.batch_offer_id
        ORDER BY MAX(batch.created_at) DESC
        LIMIT 1
      `, [stop.id, request.user.id]);
      if (activeBatchOffers.length) {
        await client.query('RELEASE SAVEPOINT dispatch_offer_create');
        return response.json({
          offerId: activeBatchOffers[0].batch_offer_id,
          riderCount: activeBatchOffers[0].rider_count,
          groupedRiderCount: activeBatchOffers[0].rider_count,
          reused: true
        });
      }
      if (activeRows.length) {
        await client.query('RELEASE SAVEPOINT dispatch_offer_create');
        return response.json({
          offerId: activeRows[0].batch_id,
          riderCount: activeRows[0].rider_count,
          reused: true
        });
      }

      let radiusKm = 0;
      const discoveredRiders = new Map();
      const candidates = await findRelationalCandidates(
        client,
        stop.id,
        pickupRadiusKm,
        selectedRiderId
      );
      for (const candidate of candidates) discoveredRiders.set(candidate.rider_id, candidate);
      radiusKm = pickupRadiusKm;
      const eligibleRiders = [...discoveredRiders.values()];
      if (!eligibleRiders.length) {
        await client.query('RELEASE SAVEPOINT dispatch_offer_create');
        return response.json({ offerId: null, riderCount: 0, reused: false });
      }

      const batchId = crypto.randomUUID();
      const timedExpiry = new Date(now + 2 * 60 * 1000).toISOString();
      for (const candidate of eligibleRiders) {
        const expiresAt = candidate.can_accept_now ? timedExpiry : null;
        await client.query(`
          INSERT INTO dispatch_offers (
            offer_id, batch_id, delivery_id, business_id, rider_id,
            search_radius_km, status, expires_at
          )
          VALUES ($1, $2::uuid, $3, $4, $5, $6, 'PENDING', $7)
          ON CONFLICT (offer_id) DO NOTHING
        `, [
          crypto.randomUUID(),
          batchId,
          stop.id,
          request.user.id,
          candidate.rider_id,
          radiusKm,
          expiresAt
        ]);
        await notifyRiderOfOffer(
          client,
          candidate.rider_id,
          stop.id,
          batchId,
          request.user.orgName || request.user.name || 'DropLag dispatch'
        );
      }
      store.deliveryOffers = store.deliveryOffers.map(offer =>
        offer.stopId === stop.id && offer.status === 'OPEN'
          ? { ...offer, status: 'CLOSED' }
          : offer
      );
      store.deliveryOffers.push({
        id: batchId,
        stopId: stop.id,
        ownerAdminId: request.user.id,
        riderIds: eligibleRiders.map(rider => rider.rider_id),
        rejectedByIds: [],
        status: 'OPEN',
        searchRadiusKm: radiusKm,
        expiresAtByRider: Object.fromEntries(eligibleRiders.map(candidate => [
          candidate.rider_id,
          candidate.can_accept_now ? timedExpiry : null
        ])),
        businessOrigin,
        createdAt: new Date(now).toISOString(),
        expiresAt: eligibleRiders.some(candidate => !candidate.can_accept_now) ? null : timedExpiry
      });
      stop.dispatchStatus = 'FINDING_RIDER';
      stop.dispatchStatusHistory = [
        ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
        { status: 'FINDING_RIDER', at: new Date(now).toISOString() }
      ];
      await client.query(`
        UPDATE dispatch_deliveries SET status = 'FINDING_RIDER', updated_at = NOW()
        WHERE delivery_id = $1 AND business_id = $2
      `, [stop.id, request.user.id]);
      await client.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, 'FINDING_RIDER', $2)
      `, [stop.id, request.user.id]);
      await client.query('RELEASE SAVEPOINT dispatch_offer_create');
      writeStore();
      return response.status(201).json({
        offerId: batchId,
        riderCount: eligibleRiders.length,
        groupedRiderCount: 0,
        radiusKm,
        reused: false
      });
    } catch (error) {
      try {
        await databaseRequestClient?.query('ROLLBACK TO SAVEPOINT dispatch_offer_create');
      } catch (rollbackError) {
        console.error('Could not roll back rider-offer creation:', rollbackError);
      }
      console.error('Could not create relational rider offers:', error);
      return response.status(503).json({ error: 'Rider discovery is temporarily unavailable.' });
    }
  }

  const activeOffer = store.deliveryOffers.find(offer =>
    offer.stopId === stop.id
    && offer.ownerAdminId === request.user.id
    && offer.status === 'OPEN'
    && (offer.expiresAt == null || new Date(offer.expiresAt).getTime() > now)
    && offer.riderIds.some(riderId => !offer.rejectedByIds.includes(riderId))
  );
  if (activeOffer) {
    return response.json({ offerId: activeOffer.id, riderCount: activeOffer.riderIds.length, reused: true });
  }

  const pickup = { lat: stop.pickupLat, lng: stop.pickupLng };
  const h3Cells = new Set(cellsWithinRadius(pickup.lat, pickup.lng, pickupRadiusKm));
  const discoveredRiders = new Map();
  const radiusKm = pickupRadiusKm;
  for (const rider of store.users) {
    const activeStops = getActiveStoreDeliveriesForRider(rider.id);
    if (rider.role !== 'DRIVER' || (selectedRiderId && rider.id !== selectedRiderId)
      || rider.status !== 'ACTIVE' || rider.driverProfileComplete === false
      || (rider.isAvailable !== true && activeStops.length === 0) || !rider.isTracking
      || !validCoordinates(rider.lat, rider.lng)
      || !hasPendingOfferCapacity(getPendingStoreOfferCount(rider.id))) continue;
    if (stop.requiredVehicleType
      && String(rider.vehicleType || '').toUpperCase() !== stop.requiredVehicleType) continue;
    if (!riderCanReceiveStoreDeliveries(rider, [stop])) continue;
    const updatedAt = new Date(rider.locationUpdatedAt || '').getTime();
    if (!Number.isFinite(updatedAt) || now - updatedAt >= 90_000) continue;
    const riderLocation = { lat: rider.lat, lng: rider.lng };
    const distanceKm = distanceInKilometers(riderLocation, pickup);
    const routeDistanceKm = distanceToActiveRiderRouteKm({
      pickup,
      riderLocation,
      activeStops
    });
    const nearCurrentLocation = distanceKm <= pickupRadiusKm
      && isWithinSearchCells(h3Cells, rider.lat, rider.lng);
    if (!nearCurrentLocation && routeDistanceKm > pickupRadiusKm) continue;
    discoveredRiders.set(rider.id, {
      rider,
      distanceKm: Math.min(distanceKm, routeDistanceKm),
      can_accept_now: riderCanAcceptStoreDeliveries(rider, [stop])
    });
  }
  const eligibleRiders = [...discoveredRiders.values()]
    .sort((left, right) => left.distanceKm - right.distanceKm);

  store.deliveryOffers = store.deliveryOffers.map(offer =>
    offer.stopId === stop.id && offer.status === 'OPEN'
      ? { ...offer, status: 'CLOSED' }
      : offer
  );
  if (eligibleRiders.length === 0) {
    writeStore();
    return response.json({ offerId: null, riderCount: 0, reused: false });
  }

  const offer = {
    id: crypto.randomUUID(),
    stopId: stop.id,
    ownerAdminId: request.user.id,
    riderIds: eligibleRiders.map(candidate => candidate.rider.id),
    rejectedByIds: [],
    status: 'OPEN',
    searchRadiusKm: radiusKm,
    expiresAtByRider: Object.fromEntries(eligibleRiders.map(candidate => [
      candidate.rider.id,
      candidate.can_accept_now ? new Date(now + 2 * 60 * 1000).toISOString() : null
    ])),
    businessOrigin,
    createdAt: new Date().toISOString(),
    expiresAt: eligibleRiders.some(candidate => !candidate.can_accept_now)
      ? null
      : new Date(now + 2 * 60 * 1000).toISOString()
  };
  store.deliveryOffers.push(offer);
  stop.dispatchStatus = 'FINDING_RIDER';
  stop.dispatchStatusHistory = [
    ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
    { status: 'FINDING_RIDER', at: offer.createdAt }
  ];
  writeStore();
  await notifyStoreRidersOfOffer(
    offer.riderIds,
    stop.id,
    offer.id,
    request.user.orgName || request.user.name || 'DropLag dispatch'
  );
  return response.status(201).json({ offerId: offer.id, riderCount: eligibleRiders.length, reused: false });
});

app.post('/api/stops/route-offers', requireUser, requireAdmin, async (request, response) => {
  const stopIds = request.body.stopIds;
  if (!Array.isArray(stopIds) || stopIds.length < 2 || stopIds.length > 5
    || stopIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 128)
    || new Set(stopIds).size !== stopIds.length) {
    return response.status(400).json({ error: 'Choose between two and five unique delivery addresses.' });
  }
  const routeStops = stopIds.map(id => store.stops.find(stop =>
    stop.id === id && stop.ownerAdminId === request.user.id
  ));
  if (routeStops.some(stop => !stop)) {
    return response.status(404).json({ error: 'One or more deliveries were not found in your business.' });
  }
  if (routeStops.some(stop => stop.assignedDriverId
    || !['UNASSIGNED', 'FINDING_RIDER'].includes(dispatchStatusFromStop(stop)))) {
    return response.status(409).json({ error: 'One or more deliveries are already assigned or in progress.' });
  }
  const firstStop = routeStops[0];
  const hasSharedPickup = routeStops.every(stop =>
    stop.pickupAddress === firstStop.pickupAddress
    && stop.pickupLat === firstStop.pickupLat
    && stop.pickupLng === firstStop.pickupLng
  );
  const hasSharedVehicle = routeStops.every(stop =>
    (stop.requiredVehicleType || '') === (firstStop.requiredVehicleType || '')
  );
  if (!hasSharedPickup || !hasSharedVehicle) {
    return response.status(400).json({ error: 'All deliveries in a trip must share the same pickup and vehicle type.' });
  }
  if (routeStops.some(stop => !stop.pickupAddress || !stop.address
    || !validCoordinates(stop.pickupLat, stop.pickupLng)
    || !validCoordinates(stop.lat, stop.lng))) {
    return response.status(400).json({
      error: 'Select exact pickup and delivery addresses from the map suggestions before finding a rider.'
    });
  }
  if (routeStops.some(stop => stop.deliveryVerificationRequired)) {
    if (!request.deliveryVerificationReady || !databaseRequestClient) {
      return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });
    }
    try {
      for (const stop of routeStops) {
        if (!await hasCurrentDeliveryVerification(databaseRequestClient, stop)) {
          return response.status(409).json({ error: 'Generate valid delivery verification codes for every address before finding a rider.' });
        }
      }
    } catch (error) {
      console.error('Could not validate route delivery verification before rider search:', error);
      return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });
    }
  }

  const selectedRiderId = request.body.riderId === undefined
    ? null
    : cleanText(request.body.riderId, 128);
  if (request.body.riderId !== undefined && !selectedRiderId) {
    return response.status(400).json({ error: 'Select a valid available rider.' });
  }
  let pickupRadiusKm;
  try {
    pickupRadiusKm = await getBusinessPickupRadiusKm(request.user.id, request);
  } catch (error) {
    console.error('Could not load pickup radius for route rider discovery:', error);
    return response.status(503).json({ error: 'Rider discovery settings are temporarily unavailable.' });
  }
  const rawBusinessOrigin = request.body.businessOrigin;
  let businessOrigin = null;
  if (rawBusinessOrigin !== undefined && rawBusinessOrigin !== null) {
    const point = {
      lat: Number(rawBusinessOrigin.lat),
      lng: Number(rawBusinessOrigin.lng)
    };
    if (!validCoordinates(point.lat, point.lng)) {
      return response.status(400).json({ error: 'The saved business search location is invalid.' });
    }
    businessOrigin = point;
  }
  const now = Date.now();

  if (request.dispatchSchemaReady) {
    const client = databaseRequestClient;
    if (!client) {
      return response.status(503).json({ error: 'Rider discovery is temporarily unavailable.' });
    }
    let savepointOpen = false;
    try {
      await client.query('SAVEPOINT route_offer_create');
      savepointOpen = true;
      const { rows: lockedDeliveries } = await client.query(`
        SELECT delivery_id FROM dispatch_deliveries
        WHERE delivery_id = ANY($1::text[]) AND business_id = $2
        ORDER BY delivery_id
        FOR UPDATE
      `, [stopIds, request.user.id]);
      if (lockedDeliveries.length !== stopIds.length) {
        await client.query('RELEASE SAVEPOINT route_offer_create');
        savepointOpen = false;
        return response.status(404).json({ error: 'One or more deliveries are not available for this trip.' });
      }
      for (const stop of routeStops) await syncDispatchDelivery(client, stop);
      await client.query(`
        UPDATE delivery_batch_offers
        SET status = 'EXPIRED'
        WHERE status = 'PENDING' AND expires_at <= NOW()
      `);
      await client.query(`
        UPDATE dispatch_offers
        SET status = 'EXPIRED'
        WHERE status = 'PENDING' AND expires_at <= NOW()
      `);
      const { rows: existingOffers } = await client.query(`
        SELECT batch.batch_offer_id, batch.rider_id
        FROM delivery_batch_offers AS batch
        WHERE batch.status = 'PENDING' AND (batch.expires_at IS NULL OR batch.expires_at > NOW())
          AND (
            SELECT COUNT(*) FROM delivery_batch_offer_items AS item
            WHERE item.batch_offer_id = batch.batch_offer_id
          ) = $2
          AND (
            SELECT COUNT(*) FROM delivery_batch_offer_items AS item
            WHERE item.batch_offer_id = batch.batch_offer_id
              AND item.delivery_id = ANY($1::text[])
              AND item.business_id = $3
          ) = $2
        ORDER BY batch.created_at DESC
      `, [stopIds, stopIds.length, request.user.id]);
      if (existingOffers.length) {
        await client.query('RELEASE SAVEPOINT route_offer_create');
        savepointOpen = false;
        return response.json({
          offerId: existingOffers[0].batch_offer_id,
          riderCount: new Set(existingOffers.map(offer => offer.rider_id)).size,
          reused: true
        });
      }

      let radiusKm = 0;
      const discoveredRiders = new Map();
      const candidates = await findRelationalCandidates(
        client,
        firstStop.id,
        pickupRadiusKm,
        selectedRiderId,
        stopIds
      );
      for (const candidate of candidates) discoveredRiders.set(candidate.rider_id, candidate);
      radiusKm = pickupRadiusKm;
      const eligibleRiders = [...discoveredRiders.values()];
      if (!eligibleRiders.length) {
        await client.query('RELEASE SAVEPOINT route_offer_create');
        savepointOpen = false;
        return response.json({ offerId: null, riderCount: 0, reused: false });
      }

      await client.query(`
        UPDATE dispatch_offers
        SET status = 'CANCELLED'
        WHERE delivery_id = ANY($1::text[]) AND business_id = $2 AND status = 'PENDING'
      `, [stopIds, request.user.id]);
      await client.query(`
        UPDATE delivery_batch_offers AS batch
        SET status = 'CANCELLED'
        WHERE batch.status = 'PENDING'
          AND EXISTS (
            SELECT 1 FROM delivery_batch_offer_items AS item
            WHERE item.batch_offer_id = batch.batch_offer_id
              AND item.delivery_id = ANY($1::text[])
          )
      `, [stopIds]);
      const timedExpiry = new Date(now + 2 * 60 * 1000).toISOString();
      const route = {
        type: 'SAME_BUSINESS_MULTI_STOP',
        stopIds,
        pickup: {
          address: firstStop.pickupAddress,
          lat: firstStop.pickupLat,
          lng: firstStop.pickupLng
        },
        businessOrigin,
        searchRadiusKm: radiusKm
      };
      for (const candidate of eligibleRiders) {
        const expiresAt = candidate.can_accept_now ? timedExpiry : null;
        const batchOfferId = crypto.randomUUID();
        await client.query(`
          INSERT INTO delivery_batch_offers
            (batch_offer_id, rider_id, status, expires_at, route)
          VALUES ($1, $2, 'PENDING', $3, $4::jsonb)
        `, [batchOfferId, candidate.rider_id, expiresAt, JSON.stringify(route)]);
        for (const [index, stop] of routeStops.entries()) {
          await client.query(`
            INSERT INTO delivery_batch_offer_items
              (batch_offer_id, delivery_id, business_id, sequence_number)
            VALUES ($1, $2, $3, $4)
          `, [batchOfferId, stop.id, request.user.id, index + 1]);
        }
        await notifyRiderOfOffer(
          client,
          candidate.rider_id,
          firstStop.id,
          batchOfferId,
          request.user.orgName || request.user.name || 'DropLag dispatch',
          routeStops.length
        );
      }
      await client.query(`
        UPDATE dispatch_deliveries
        SET status = 'FINDING_RIDER', updated_at = NOW()
        WHERE delivery_id = ANY($1::text[]) AND business_id = $2
      `, [stopIds, request.user.id]);
      for (const stop of routeStops) {
        stop.dispatchStatus = 'FINDING_RIDER';
        stop.dispatchStatusHistory = [
          ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
          { status: 'FINDING_RIDER', at: new Date(now).toISOString() }
        ];
        await client.query(`
          INSERT INTO delivery_status_history (delivery_id, status, actor_id)
          VALUES ($1, 'FINDING_RIDER', $2)
        `, [stop.id, request.user.id]);
      }
      await client.query('RELEASE SAVEPOINT route_offer_create');
      savepointOpen = false;
      writeStore();
      return response.status(201).json({
        offerId: null,
        riderCount: eligibleRiders.length,
        reused: false
      });
    } catch (error) {
      if (savepointOpen) {
        try {
          await client.query('ROLLBACK TO SAVEPOINT route_offer_create');
          await client.query('RELEASE SAVEPOINT route_offer_create');
        } catch (rollbackError) {
          console.error('Could not roll back grouped rider-offer creation:', rollbackError);
        }
      }
      console.error('Could not create grouped rider offers:', error);
      return response.status(503).json({ error: 'Rider discovery is temporarily unavailable.' });
    }
  }

  const matchingOffer = store.deliveryOffers.find(offer =>
    offer.ownerAdminId === request.user.id
    && offer.status === 'OPEN'
    && (offer.expiresAt == null || new Date(offer.expiresAt).getTime() > now)
    && Array.isArray(offer.stopIds)
    && offer.stopIds.length === stopIds.length
    && offer.stopIds.every((id, index) => id === stopIds[index])
  );
  if (matchingOffer) {
    return response.json({
      offerId: matchingOffer.id,
      riderCount: matchingOffer.riderIds.length,
      reused: true
    });
  }

  const pickup = { lat: firstStop.pickupLat, lng: firstStop.pickupLng };
  const h3Cells = new Set(cellsWithinRadius(pickup.lat, pickup.lng, pickupRadiusKm));
  const discoveredRiders = new Map();
  const radiusKm = pickupRadiusKm;
  for (const rider of store.users) {
    const activeStops = getActiveStoreDeliveriesForRider(rider.id);
    if (rider.role !== 'DRIVER' || (selectedRiderId && rider.id !== selectedRiderId)
      || rider.status !== 'ACTIVE' || rider.driverProfileComplete === false
      || (rider.isAvailable !== true && activeStops.length === 0) || !rider.isTracking
      || !validCoordinates(rider.lat, rider.lng)
      || !hasPendingOfferCapacity(getPendingStoreOfferCount(rider.id))
      || (firstStop.requiredVehicleType
        && String(rider.vehicleType || '').toUpperCase() !== firstStop.requiredVehicleType)
      || !riderCanReceiveStoreDeliveries(rider, routeStops)) continue;
    const locationUpdatedAt = new Date(rider.locationUpdatedAt || '').getTime();
    if (!Number.isFinite(locationUpdatedAt) || now - locationUpdatedAt >= 90_000) continue;
    const riderLocation = { lat: rider.lat, lng: rider.lng };
    const distanceKm = distanceInKilometers(riderLocation, pickup);
    const routeDistanceKm = distanceToActiveRiderRouteKm({
      pickup,
      riderLocation,
      activeStops
    });
    const nearCurrentLocation = distanceKm <= pickupRadiusKm
      && isWithinSearchCells(h3Cells, rider.lat, rider.lng);
    if (!nearCurrentLocation && routeDistanceKm > pickupRadiusKm) continue;
    discoveredRiders.set(rider.id, {
      rider,
      distanceKm: Math.min(distanceKm, routeDistanceKm),
      can_accept_now: riderCanAcceptStoreDeliveries(rider, routeStops)
    });
  }
  const eligibleRiders = [...discoveredRiders.values()]
    .sort((left, right) => left.distanceKm - right.distanceKm);
  if (!eligibleRiders.length) {
    return response.json({ offerId: null, riderCount: 0, reused: false });
  }

  store.deliveryOffers = store.deliveryOffers.map(offer =>
    (stopIds.includes(offer.stopId) || offer.stopIds?.some(id => stopIds.includes(id)))
      && offer.status === 'OPEN'
      ? { ...offer, status: 'CLOSED' }
      : offer
  );
  const offer = {
    id: crypto.randomUUID(),
    stopId: firstStop.id,
    stopIds,
    ownerAdminId: request.user.id,
    riderIds: eligibleRiders.map(candidate => candidate.rider.id),
    rejectedByIds: [],
    status: 'OPEN',
    searchRadiusKm: radiusKm,
    expiresAtByRider: Object.fromEntries(eligibleRiders.map(candidate => [
      candidate.rider.id,
      candidate.can_accept_now ? new Date(now + 2 * 60 * 1000).toISOString() : null
    ])),
    businessOrigin,
    createdAt: new Date(now).toISOString(),
    expiresAt: eligibleRiders.some(candidate => !candidate.can_accept_now)
      ? null
      : new Date(now + 2 * 60 * 1000).toISOString()
  };
  store.deliveryOffers.push(offer);
  for (const stop of routeStops) {
    stop.dispatchStatus = 'FINDING_RIDER';
    stop.dispatchStatusHistory = [
      ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
      { status: 'FINDING_RIDER', at: offer.createdAt }
    ];
  }
  writeStore();
  await notifyStoreRidersOfOffer(
    offer.riderIds,
    firstStop.id,
    offer.id,
    request.user.orgName || request.user.name || 'DropLag dispatch',
    routeStops.length
  );
  return response.status(201).json({
    offerId: offer.id,
    riderCount: eligibleRiders.length,
    reused: false
  });
});

app.get('/api/delivery-offers', requireUser, async (request, response) => {
  const now = Date.now();
  if (request.dispatchSchemaReady) {
    try {
      await databaseRequestClient.query(`
        UPDATE dispatch_offers
        SET status = 'EXPIRED'
        WHERE status = 'PENDING' AND expires_at <= NOW()
      `);
      await databaseRequestClient.query(`
        UPDATE delivery_batch_offers
        SET status = 'EXPIRED'
        WHERE status = 'PENDING' AND expires_at <= NOW()
      `);
    } catch (error) {
      console.error('Could not expire stale delivery offers:', error);
      return response.status(503).json({ error: 'Delivery offers are temporarily unavailable.' });
    }
  }
  const visibleOffers = store.deliveryOffers.filter(offer => {
    if (request.user.role === 'ADMIN') {
      return offer.ownerAdminId === request.user.id
        && (offer.status === 'ACCEPTED'
          && ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION']
            .includes(store.stops.find(stop => stop.id === offer.stopId)?.dispatchStatus)
          || (offer.status === 'OPEN'
            && (offer.expiresAt == null || new Date(offer.expiresAt).getTime() > now)));
    }
    return request.user.role === 'DRIVER'
      && offer.status === 'OPEN'
      && isRiderOfferUnexpired(offer, request.user.id, now)
      && offer.riderIds.includes(request.user.id)
      && !offer.rejectedByIds.includes(request.user.id)
      && request.user.isTracking === true
      && validCoordinates(request.user.lat, request.user.lng)
      && Number.isFinite(new Date(request.user.locationUpdatedAt || '').getTime())
      && now - new Date(request.user.locationUpdatedAt).getTime() < 90_000;
  });

  const relationalCanAcceptByOffer = new Map();
  if (request.dispatchSchemaReady && request.user.role === 'DRIVER') {
    try {
      for (const offer of visibleOffers) {
        const deliveryIds = Array.isArray(offer.stopIds) ? offer.stopIds : [offer.stopId];
        const eligible = await filterRelationalCandidatesByCapacity(
          databaseRequestClient,
          [{ rider_id: request.user.id }],
          deliveryIds
        );
        relationalCanAcceptByOffer.set(offer.id, eligible.length === 1);
      }
    } catch (error) {
      console.error('Could not refresh queued offer capacity:', error);
      return response.status(503).json({ error: 'Delivery offer capacity is temporarily unavailable.' });
    }
  }

  const offers = visibleOffers.flatMap(offer => {
    const groupedStopRecords = (Array.isArray(offer.stopIds) ? offer.stopIds : [offer.stopId])
      .map(id => store.stops.find(item =>
        item.id === id && item.ownerAdminId === offer.ownerAdminId
      ))
      .filter(Boolean);
    if (!groupedStopRecords.length) return [];
    const stop = groupedStopRecords[0];
    const stopSummaries = groupedStopRecords.map(item => ({
      id: item.id,
      name: item.name,
      address: item.address,
      lat: item.lat,
      lng: item.lng,
      pickupAddress: item.pickupAddress,
      pickupLat: item.pickupLat,
      pickupLng: item.pickupLng,
      packages: item.packages,
      packageDescription: item.packageDescription || '',
      packageWeightKg: item.packageWeightKg ?? null,
      packageSize: item.packageSize || '',
      priority: item.priority,
      riderEarningsNgn: item.riderEarningsNgn ?? null,
      assignedDriverId: item.assignedDriverId || ''
    }));
    const rider = offer.status === 'ACCEPTED'
      ? store.users.find(user => user.id === offer.acceptedRiderId && user.role === 'DRIVER')
      : null;
    const pickup = { lat: stop.pickupLat, lng: stop.pickupLng };
    const driverLocation = request.user.role === 'DRIVER'
      ? { lat: request.user.lat, lng: request.user.lng }
      : null;
    let routeDistanceKm = validCoordinates(pickup.lat, pickup.lng) ? 0 : null;
    let routeOrigin = pickup;
    for (const routeStop of stopSummaries) {
      if (!validCoordinates(routeOrigin.lat, routeOrigin.lng)
        || !validCoordinates(routeStop.lat, routeStop.lng)) {
        routeDistanceKm = null;
        break;
      }
      routeDistanceKm += distanceInKilometers(routeOrigin, { lat: routeStop.lat, lng: routeStop.lng });
      routeOrigin = { lat: routeStop.lat, lng: routeStop.lng };
    }
    return [{
      id: offer.id,
      status: offer.status,
      canAccept: request.user.role !== 'DRIVER'
        || (relationalCanAcceptByOffer.has(offer.id)
          ? relationalCanAcceptByOffer.get(offer.id)
          : riderCanAcceptStoreDeliveries(request.user, groupedStopRecords)),
      batch: stopSummaries.length > 1,
      batchStops: stopSummaries,
      createdAt: offer.createdAt,
      expiresAt: request.user.role === 'DRIVER'
        ? (offer.expiresAtByRider
          && Object.hasOwn(offer.expiresAtByRider, request.user.id)
          ? offer.expiresAtByRider[request.user.id]
          : offer.expiresAt)
        : offer.expiresAt,
      stop: stopSummaries[0],
      businessName: store.users.find(user => user.id === offer.ownerAdminId)?.orgName || 'Business',
      pickupDistanceKm: driverLocation && validCoordinates(driverLocation.lat, driverLocation.lng)
        ? distanceInKilometers(driverLocation, pickup)
        : null,
      routeDistanceKm,
      routeEtaMinutes: routeDistanceKm === null ? null : Math.max(1, Math.ceil(routeDistanceKm / 20 * 60)),
      rider: rider ? {
        id: rider.id,
        name: rider.name,
        phone: rider.phone || '',
        vehicle: rider.vehicle || '',
        zone: rider.zone || '',
        lat: validCoordinates(rider.lat, rider.lng) ? rider.lat : null,
        lng: validCoordinates(rider.lat, rider.lng) ? rider.lng : null,
        locationUpdatedAt: rider.locationUpdatedAt || null
      } : null
    }];
  });
  if (request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(`
        SELECT batch.batch_offer_id, batch.rider_id, batch.status,
               batch.expires_at, batch.route,
               item.delivery_id, item.business_id, item.sequence_number,
               delivery.status AS dispatch_status, delivery.pickup_address,
               delivery.pickup_lat, delivery.pickup_lng,
               delivery.destination_address, delivery.destination_lat,
               delivery.destination_lng, delivery.package_count,
               delivery.package_description, delivery.package_size,
               delivery.package_weight_kg, delivery.rider_earnings_ngn,
               delivery.deadline_at
        FROM delivery_batch_offers AS batch
        JOIN delivery_batch_offer_items AS item
          ON item.batch_offer_id = batch.batch_offer_id
        JOIN dispatch_deliveries AS delivery
          ON delivery.delivery_id = item.delivery_id
         AND delivery.business_id = item.business_id
        WHERE (
          ($1 = 'DRIVER' AND batch.rider_id = $2 AND batch.status = 'PENDING'
            AND (batch.expires_at IS NULL OR batch.expires_at > NOW()))
          OR ($1 = 'ADMIN' AND item.business_id = $2 AND batch.status = 'ACCEPTED')
        )
          AND (
            $1 <> 'DRIVER'
            OR (
              EXISTS (
                SELECT 1
                FROM rider_dispatch_profiles AS profile
                WHERE profile.rider_id = batch.rider_id
                  AND profile.is_active = TRUE
                  AND (
                    profile.is_available = TRUE
                    OR EXISTS (
                      SELECT 1
                      FROM delivery_assignments AS active_assignment
                      JOIN dispatch_deliveries AS active_delivery
                        ON active_delivery.delivery_id = active_assignment.delivery_id
                       AND active_delivery.business_id = active_assignment.business_id
                      WHERE active_assignment.rider_id = profile.rider_id
                        AND active_assignment.status = 'ACTIVE'
                        AND active_delivery.status NOT IN ('DELIVERED', 'COMPLETED', 'FAILED',
                          'UNDELIVERED', 'DELIVERY_FAILED', 'CANCELLED')
                    )
                  )
              )
              AND (
                (
                  SELECT COUNT(DISTINCT route_item.business_id)
                  FROM delivery_batch_offer_items AS route_item
                  WHERE route_item.batch_offer_id = batch.batch_offer_id
                ) = 1
                OR NOT EXISTS (
                  SELECT 1
                  FROM delivery_batch_offer_items AS restricted_item
                  WHERE restricted_item.batch_offer_id = batch.batch_offer_id
                    AND NOT EXISTS (
                      SELECT 1
                      FROM dispatch_business_riders AS membership
                      WHERE membership.business_id = restricted_item.business_id
                        AND membership.rider_id = batch.rider_id
                        AND membership.active = TRUE
                    )
                )
              )
            )
          )
        ORDER BY batch.created_at DESC, item.sequence_number
      `, [request.user.role, request.user.id]);
      const groups = new Map();
      for (const row of rows) {
        const stopRecord = store.stops.find(stop =>
          stop.id === row.delivery_id && stop.ownerAdminId === row.business_id
        );
        if (!stopRecord) continue;
        const stop = {
          id: stopRecord.id,
          ownerAdminId: row.business_id,
          name: stopRecord.name,
          address: row.destination_address,
          lat: Number(row.destination_lat),
          lng: Number(row.destination_lng),
          pickupAddress: row.pickup_address,
          pickupLat: Number(row.pickup_lat),
          pickupLng: Number(row.pickup_lng),
          packages: row.package_count,
          packageDescription: row.package_description,
          packageSize: row.package_size || '',
          packageWeightKg: row.package_weight_kg === null ? null : Number(row.package_weight_kg),
          riderEarningsNgn: row.rider_earnings_ngn === null ? null : Number(row.rider_earnings_ngn),
          deliveryDeadlineAt: row.deadline_at,
          dispatchStatus: row.dispatch_status,
          assignedDriverId: row.status === 'ACCEPTED' ? row.rider_id : ''
        };
        const id = row.batch_offer_id;
        let group = groups.get(id);
        if (!group) {
          const rider = row.status === 'ACCEPTED'
            ? store.users.find(user => user.id === row.rider_id && user.role === 'DRIVER')
            : null;
          group = {
            id,
            status: row.status === 'ACCEPTED' ? 'ACCEPTED' : 'OPEN',
            batch: true,
            batchStops: [],
            stop: null,
            expiresAt: row.expires_at,
            route: row.route,
            rider: rider ? {
              id: rider.id,
              name: rider.name,
              phone: rider.phone || '',
              vehicle: rider.vehicle || '',
              zone: rider.zone || '',
              lat: validCoordinates(rider.lat, rider.lng) ? rider.lat : null,
              lng: validCoordinates(rider.lat, rider.lng) ? rider.lng : null,
              locationUpdatedAt: rider.locationUpdatedAt || null
            } : null,
            businessName: store.users.find(user => user.id === row.business_id)?.orgName || 'Business'
          };
          groups.set(id, group);
        }
        group.batchStops.push(stop);
        if (!group.stop) group.stop = stop;
      }
      if (request.user.role === 'DRIVER') {
        for (const group of groups.values()) {
          if (group.status !== 'OPEN') {
            group.canAccept = true;
            continue;
          }
          const eligible = await filterRelationalCandidatesByCapacity(
            databaseRequestClient,
            [{ rider_id: request.user.id }],
            group.batchStops.map(stop => stop.id)
          );
          group.canAccept = eligible.length === 1;
        }
      }
      if (request.user.role === 'DRIVER') {
        offers.push(...groups.values());
      } else {
        for (const group of groups.values()) {
          for (const stop of group.batchStops) {
            offers.push({ ...group, stop, batchStops: [stop] });
          }
        }
      }
    } catch (error) {
      console.error('Could not load delivery batch offers:', error);
      return response.status(503).json({ error: 'Delivery batch offers are temporarily unavailable.' });
    }
  }
  response.setHeader('Cache-Control', 'private, no-store');
  return response.json({ offers });
});

app.get('/api/dispatch/notifications', requireUser, rateLimit({ windowMs: 60_000, limit: 60 }), async (request, response) => {
  if (!request.dispatchSchemaReady) {
    const notifications = store.dispatchNotifications
      .filter(notification => notification.recipientId === request.user.id)
      .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))
      .slice(0, 100)
      .map(notification => ({
        notification_id: notification.id,
        delivery_id: notification.deliveryId,
        notification_type: notification.notificationType,
        payload: notification.payload,
        created_at: notification.createdAt,
        read_at: notification.readAt
      }));
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ notifications });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT notification_id, delivery_id, notification_type, payload, created_at, read_at
      FROM dispatch_notifications
      WHERE recipient_id = $1
      ORDER BY created_at DESC
      LIMIT 100
    `, [request.user.id]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ notifications: rows });
  } catch (error) {
    console.error('Could not load dispatch notifications:', error);
    return response.status(503).json({ error: 'Notifications are temporarily unavailable.' });
  }
});

app.patch('/api/dispatch/notifications/:id/read', requireUser, async (request, response) => {
  if (!request.dispatchSchemaReady) {
    if (usesDatabase && !databaseRequestClient) {
      return response.status(503).json({ error: 'Dispatch notifications are unavailable.' });
    }
    const notification = store.dispatchNotifications.find(item =>
      item.id === request.params.id && item.recipientId === request.user.id
    );
    if (!notification) return response.status(404).json({ error: 'Notification not found.' });
    notification.readAt ||= new Date().toISOString();
    writeStore();
    return response.json({ ok: true });
  }
  try {
    const { rowCount } = await databaseRequestClient.query(`
      UPDATE dispatch_notifications SET read_at = COALESCE(read_at, NOW())
      WHERE notification_id::text = $1 AND recipient_id = $2
    `, [request.params.id, request.user.id]);
    if (!rowCount) return response.status(404).json({ error: 'Notification not found.' });
    return response.json({ ok: true });
  } catch (error) {
    console.error('Could not mark dispatch notification as read:', error);
    return response.status(503).json({ error: 'Notification status could not be updated.' });
  }
});

app.delete('/api/dispatch/notifications', requireUser, async (request, response) => {
  if (!request.dispatchSchemaReady) {
    if (usesDatabase && !databaseRequestClient) {
      return response.status(503).json({ error: 'Dispatch notifications are unavailable.' });
    }
    const before = store.dispatchNotifications.length;
    store.dispatchNotifications = store.dispatchNotifications.filter(item =>
      item.recipientId !== request.user.id
    );
    writeStore();
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ ok: true, deletedCount: before - store.dispatchNotifications.length });
  }
  try {
    const { rowCount } = await databaseRequestClient.query(
      'DELETE FROM dispatch_notifications WHERE recipient_id = $1',
      [request.user.id]
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ ok: true, deletedCount: rowCount });
  } catch (error) {
    console.error('Could not clear dispatch notifications:', error);
    return response.status(503).json({ error: 'Notifications could not be cleared.' });
  }
});

app.delete('/api/dispatch/notifications/:id', requireUser, async (request, response) => {
  if (!request.dispatchSchemaReady) {
    if (usesDatabase && !databaseRequestClient) {
      return response.status(503).json({ error: 'Dispatch notifications are unavailable.' });
    }
    const before = store.dispatchNotifications.length;
    store.dispatchNotifications = store.dispatchNotifications.filter(item =>
      item.id !== request.params.id || item.recipientId !== request.user.id
    );
    if (before === store.dispatchNotifications.length) {
      return response.status(404).json({ error: 'Notification not found.' });
    }
    writeStore();
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ ok: true });
  }
  try {
    const { rowCount } = await databaseRequestClient.query(`
      DELETE FROM dispatch_notifications
      WHERE notification_id::text = $1 AND recipient_id = $2
    `, [request.params.id, request.user.id]);
    if (!rowCount) return response.status(404).json({ error: 'Notification not found.' });
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ ok: true });
  } catch (error) {
    console.error('Could not clear dispatch notification:', error);
    return response.status(503).json({ error: 'Notification could not be cleared.' });
  }
});

app.get('/api/super-admin/drivers/:id/messages', requireUser, requireSuperAdmin, async (request, response) => {
  if (!request.driverMessagesReady) return response.status(503).json({ error: 'Rider messaging is unavailable.' });
  const driver = store.users.find(user =>
    user.id === request.params.id && user.role === 'DRIVER' && user.status === 'ACTIVE'
  );
  if (!driver) return response.status(404).json({ error: 'An active rider conversation is not available.' });
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT message_id, driver_id, sender_id, body, sent_at
      FROM superadmin_driver_messages
      WHERE driver_id = $1
      ORDER BY sent_at, message_id
      LIMIT 200
    `, [driver.id]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ messages: rows });
  } catch (error) {
    console.error('Could not load Super Admin rider messages:', error);
    return response.status(503).json({ error: 'Rider messages could not be loaded.' });
  }
});

app.post('/api/super-admin/drivers/:id/messages', requireUser, requireSuperAdmin, rateLimit({ limit: 60 }), async (request, response) => {
  if (!request.driverMessagesReady) return response.status(503).json({ error: 'Rider messaging is unavailable.' });
  const driver = store.users.find(user =>
    user.id === request.params.id && user.role === 'DRIVER' && user.status === 'ACTIVE'
  );
  if (!driver) return response.status(404).json({ error: 'An active rider conversation is not available.' });
  const body = cleanText(request.body.message, 2000);
  if (!body) return response.status(400).json({ error: 'Type a message before sending.' });
  const clientMessageId = request.body.clientMessageId || crypto.randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    return response.status(400).json({ error: 'The message retry identifier is invalid.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO superadmin_driver_messages (
        message_id, driver_id, sender_id, client_message_id, body
      ) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (sender_id, client_message_id) DO NOTHING
      RETURNING message_id, driver_id, sender_id, body, sent_at
    `, [crypto.randomUUID(), driver.id, request.user.id, clientMessageId, body]);
    const message = rows[0];
    if (!message) return response.status(409).json({ error: 'This message has already been sent.' });
    notifyRealtimeRoom(`user:${driver.id}`, 'dispatch:driver-message', message);
    await sendMessageBrowserPush(driver.id, message);
    return response.status(201).json({ message });
  } catch (error) {
    console.error('Could not send a Super Admin rider message:', error);
    return response.status(503).json({ error: 'The rider message could not be sent right now.' });
  }
});

app.get('/api/driver/super-admin/messages', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER' || !request.driverMessagesReady) {
    return response.status(403).json({ error: 'This rider conversation is not available.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT message_id, driver_id, sender_id, body, sent_at
      FROM superadmin_driver_messages
      WHERE driver_id = $1
      ORDER BY sent_at, message_id
      LIMIT 200
    `, [request.user.id]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ messages: rows });
  } catch (error) {
    console.error('Could not load the driver Super Admin conversation:', error);
    return response.status(503).json({ error: 'Super Admin messages could not be loaded.' });
  }
});

app.post('/api/driver/super-admin/messages', requireUser, rateLimit({ limit: 60 }), async (request, response) => {
  if (request.user.role !== 'DRIVER' || !request.driverMessagesReady) {
    return response.status(403).json({ error: 'This rider conversation is not available.' });
  }
  const body = cleanText(request.body.message, 2000);
  if (!body) return response.status(400).json({ error: 'Type a message before sending.' });
  const owner = store.users.find(isSuperAdmin);
  if (!owner) return response.status(503).json({ error: 'The Super Admin account is unavailable.' });
  const clientMessageId = request.body.clientMessageId || crypto.randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    return response.status(400).json({ error: 'The message retry identifier is invalid.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO superadmin_driver_messages (
        message_id, driver_id, sender_id, client_message_id, body
      ) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (sender_id, client_message_id) DO NOTHING
      RETURNING message_id, driver_id, sender_id, body, sent_at
    `, [crypto.randomUUID(), request.user.id, request.user.id, clientMessageId, body]);
    const message = rows[0];
    if (!message) return response.status(409).json({ error: 'This message has already been sent.' });
    notifyRealtimeRoom(`user:${owner.id}`, 'dispatch:driver-message', message);
    await sendMessageBrowserPush(owner.id, message);
    return response.status(201).json({ message });
  } catch (error) {
    console.error('Could not send a rider message to Super Admin:', error);
    return response.status(503).json({ error: 'Your message could not be sent right now.' });
  }
});

function businessDriverConversationForUser(user, driverId) {
  const resolvedDriverId = user.role === 'DRIVER' ? user.id : driverId;
  const driver = store.users.find(item =>
    item.id === resolvedDriverId && item.role === 'DRIVER' && item.status === 'ACTIVE'
  );
  const adminId = user.role === 'ADMIN' ? user.id : driver?.ownerAdminId;
  const conversationId = businessDriverConversationId(adminId, driver?.id);
  return conversationId
    ? resolveBusinessDriverConversation(conversationId, user, store.users)
    : null;
}

app.get('/api/admin/drivers/:id/messages', requireUser, rateLimit({ limit: 120 }), async (request, response) => {
  if (request.user.role !== 'ADMIN' || !request.businessDriverMessagesReady) {
    return response.status(request.user.role === 'ADMIN' ? 503 : 403)
      .json({ error: request.user.role === 'ADMIN' ? 'Rider messaging is unavailable.' : 'This account cannot access rider conversations.' });
  }
  const conversation = businessDriverConversationForUser(request.user, request.params.id);
  if (!conversation) return response.status(404).json({ error: 'An active rider conversation is not available.' });
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT message_id, business_id, driver_id, sender_id, body, sent_at
      FROM business_driver_messages
      WHERE business_id = $1 AND driver_id = $2
      ORDER BY sent_at, message_id
      LIMIT 200
    `, [conversation.adminId, conversation.driverId]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ messages: rows });
  } catch (error) {
    console.error('Could not load a business rider conversation:', error);
    return response.status(503).json({ error: 'Rider messages could not be loaded.' });
  }
});

app.post('/api/admin/drivers/:id/messages', requireUser, rateLimit({ limit: 60 }), async (request, response) => {
  if (request.user.role !== 'ADMIN' || !request.businessDriverMessagesReady) {
    return response.status(request.user.role === 'ADMIN' ? 503 : 403)
      .json({ error: request.user.role === 'ADMIN' ? 'Rider messaging is unavailable.' : 'This account cannot send rider messages.' });
  }
  const conversation = businessDriverConversationForUser(request.user, request.params.id);
  if (!conversation) return response.status(404).json({ error: 'An active rider conversation is not available.' });
  const body = cleanText(request.body.message, 2000);
  if (!body) return response.status(400).json({ error: 'Type a message before sending.' });
  const clientMessageId = request.body.clientMessageId || crypto.randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    return response.status(400).json({ error: 'The message retry identifier is invalid.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO business_driver_messages (
        message_id, business_id, driver_id, sender_id, client_message_id, body
      ) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (sender_id, client_message_id) DO NOTHING
      RETURNING message_id, business_id, driver_id, sender_id, body, sent_at
    `, [
      crypto.randomUUID(),
      conversation.adminId,
      conversation.driverId,
      request.user.id,
      clientMessageId,
      body
    ]);
    const message = rows[0];
    if (!message) return response.status(409).json({ error: 'This message has already been sent.' });
    notifyRealtimeRoom(`user:${conversation.recipientId}`, 'dispatch:driver-message', message);
    await sendMessageBrowserPush(conversation.recipientId, message);
    return response.status(201).json({ message });
  } catch (error) {
    console.error('Could not send a business rider message:', error);
    return response.status(503).json({ error: 'The rider message could not be sent right now.' });
  }
});

app.get('/api/driver/business-admin/messages', requireUser, rateLimit({ limit: 120 }), async (request, response) => {
  if (request.user.role !== 'DRIVER' || !request.businessDriverMessagesReady) {
    return response.status(request.user.role === 'DRIVER' ? 503 : 403)
      .json({ error: request.user.role === 'DRIVER' ? 'Rider messaging is unavailable.' : 'This account cannot access rider conversations.' });
  }
  const conversation = businessDriverConversationForUser(request.user, request.user.id);
  if (!conversation) return response.status(404).json({ error: 'Your business conversation is not available.' });
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT message_id, business_id, driver_id, sender_id, body, sent_at
      FROM business_driver_messages
      WHERE business_id = $1 AND driver_id = $2
      ORDER BY sent_at, message_id
      LIMIT 200
    `, [conversation.adminId, conversation.driverId]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ messages: rows });
  } catch (error) {
    console.error('Could not load the rider business conversation:', error);
    return response.status(503).json({ error: 'Business messages could not be loaded.' });
  }
});

app.post('/api/driver/business-admin/messages', requireUser, rateLimit({ limit: 60 }), async (request, response) => {
  if (request.user.role !== 'DRIVER' || !request.businessDriverMessagesReady) {
    return response.status(request.user.role === 'DRIVER' ? 503 : 403)
      .json({ error: request.user.role === 'DRIVER' ? 'Rider messaging is unavailable.' : 'This account cannot send rider messages.' });
  }
  const conversation = businessDriverConversationForUser(request.user, request.user.id);
  if (!conversation) return response.status(404).json({ error: 'Your business conversation is not available.' });
  const body = cleanText(request.body.message, 2000);
  if (!body) return response.status(400).json({ error: 'Type a message before sending.' });
  const clientMessageId = request.body.clientMessageId || crypto.randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    return response.status(400).json({ error: 'The message retry identifier is invalid.' });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO business_driver_messages (
        message_id, business_id, driver_id, sender_id, client_message_id, body
      ) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (sender_id, client_message_id) DO NOTHING
      RETURNING message_id, business_id, driver_id, sender_id, body, sent_at
    `, [
      crypto.randomUUID(),
      conversation.adminId,
      conversation.driverId,
      request.user.id,
      clientMessageId,
      body
    ]);
    const message = rows[0];
    if (!message) return response.status(409).json({ error: 'This message has already been sent.' });
    notifyRealtimeRoom(`user:${conversation.recipientId}`, 'dispatch:driver-message', message);
    await sendMessageBrowserPush(conversation.recipientId, message);
    return response.status(201).json({ message });
  } catch (error) {
    console.error('Could not send a rider message to the business:', error);
    return response.status(503).json({ error: 'Your message could not be sent right now.' });
  }
});

app.get('/api/dispatch/deliveries/:id/messages', requireUser, rateLimit({ limit: 120 }), async (request, response) => {
  if (!request.deliveryMessagingReady) return response.status(503).json({ error: 'Delivery messaging is unavailable.' });
  if (!['ADMIN', 'DRIVER'].includes(request.user.role)) {
    return response.status(403).json({ error: 'This account cannot access delivery conversations.' });
  }
  try {
    const authorized = await databaseRequestClient.query(`
      SELECT 1
      FROM dispatch_deliveries AS delivery
      JOIN delivery_assignments AS assignment
        ON assignment.delivery_id = delivery.delivery_id
       AND assignment.business_id = delivery.business_id
      WHERE delivery.delivery_id = $1
        AND (
          ($2 = 'ADMIN' AND delivery.business_id = $3)
          OR ($2 = 'DRIVER' AND assignment.rider_id = $3)
        )
        AND assignment.status IN ('ACTIVE', 'COMPLETED')
      LIMIT 1
    `, [request.params.id, request.user.role, request.user.id]);
    if (!authorized.rowCount) {
      return response.status(404).json({ error: 'No delivery conversation is available to this account.' });
    }
    await databaseRequestClient.query(`
      UPDATE delivery_messages AS message
      SET delivered_at = COALESCE(message.delivered_at, NOW()),
          read_at = COALESCE(message.read_at, NOW())
      WHERE message.delivery_id = $1 AND message.sender_id <> $3
        AND EXISTS (
          SELECT 1 FROM dispatch_deliveries AS delivery
          JOIN delivery_assignments AS assignment
            ON assignment.delivery_id = delivery.delivery_id
           AND assignment.business_id = delivery.business_id
          WHERE delivery.delivery_id = message.delivery_id
            AND (
              ($2 = 'ADMIN' AND delivery.business_id = $3)
              OR ($2 = 'DRIVER' AND assignment.rider_id = $3)
            )
            AND assignment.status IN ('ACTIVE', 'COMPLETED')
        )
    `, [request.params.id, request.user.role, request.user.id]);
    await databaseRequestClient.query(`
      UPDATE dispatch_notifications
      SET read_at = COALESCE(read_at, NOW())
      WHERE recipient_id = $1 AND delivery_id = $2
        AND notification_type = 'DELIVERY_MESSAGE' AND read_at IS NULL
    `, [request.user.id, request.params.id]);
    const { rows } = await databaseRequestClient.query(`
      SELECT message.message_id, message.client_message_id, message.sender_id,
             message.body, message.sent_at,
             message.delivered_at, message.read_at
      FROM delivery_messages AS message
      JOIN dispatch_deliveries AS delivery
        ON delivery.delivery_id = message.delivery_id
       AND delivery.business_id = message.business_id
      WHERE message.delivery_id = $1
        AND (
          ($2 = 'ADMIN' AND delivery.business_id = $3)
          OR ($2 = 'DRIVER' AND message.rider_id = $3)
        )
        AND EXISTS (
          SELECT 1 FROM delivery_assignments AS assignment
          WHERE assignment.delivery_id = message.delivery_id
            AND assignment.business_id = message.business_id
            AND assignment.rider_id = message.rider_id
            AND assignment.status IN ('ACTIVE', 'COMPLETED')
        )
      ORDER BY message.sent_at, message.message_id
      LIMIT 200
    `, [request.params.id, request.user.role, request.user.id]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ messages: rows });
  } catch (error) {
    console.error('Could not load authorized delivery messages:', error);
    return response.status(503).json({ error: 'Delivery messages are temporarily unavailable.' });
  }
});

app.post('/api/dispatch/deliveries/:id/messages', requireUser, rateLimit({ limit: 60 }), async (request, response) => {
  if (!request.deliveryMessagingReady) return response.status(503).json({ error: 'Delivery messaging is unavailable.' });
  if (!['ADMIN', 'DRIVER'].includes(request.user.role)) {
    return response.status(403).json({ error: 'This account cannot send delivery messages.' });
  }
  const body = cleanText(request.body.message, 2000);
  if (!body) return response.status(400).json({ error: 'Type a message before sending.' });
  const clientMessageId = request.body.clientMessageId || crypto.randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
    return response.status(400).json({ error: 'The message retry identifier is invalid.' });
  }
  let messageSavepoint = false;
  try {
    const authorized = await databaseRequestClient.query(`
      SELECT 1
      FROM dispatch_deliveries AS delivery
      JOIN delivery_assignments AS assignment
        ON assignment.delivery_id = delivery.delivery_id
       AND assignment.business_id = delivery.business_id
       AND assignment.status IN ('ACTIVE', 'COMPLETED')
      WHERE delivery.delivery_id = $1
        AND (
          ($2 = 'ADMIN' AND delivery.business_id = $3)
          OR ($2 = 'DRIVER' AND assignment.rider_id = $3)
        )
      LIMIT 1
    `, [request.params.id, request.user.role, request.user.id]);
    if (!authorized.rowCount) {
      return response.status(404).json({ error: 'No delivery conversation is available to this account.' });
    }
    await databaseRequestClient.query('SAVEPOINT dispatch_message_send');
    messageSavepoint = true;
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO delivery_messages (
        message_id, client_message_id, delivery_id, business_id, rider_id, sender_id, body
      )
      SELECT $1, $2, delivery.delivery_id, delivery.business_id, assignment.rider_id, $3, $4
      FROM dispatch_deliveries AS delivery
      JOIN delivery_assignments AS assignment
        ON assignment.delivery_id = delivery.delivery_id
       AND assignment.business_id = delivery.business_id
       AND assignment.status IN ('ACTIVE', 'COMPLETED')
      WHERE delivery.delivery_id = $5
        AND (
          ($6 = 'ADMIN' AND delivery.business_id = $3)
          OR ($6 = 'DRIVER' AND assignment.rider_id = $3)
        )
      ON CONFLICT (sender_id, client_message_id)
        WHERE client_message_id IS NOT NULL DO NOTHING
      RETURNING message_id, client_message_id, delivery_id, business_id, rider_id,
                sender_id, body, sent_at
    `, [
      crypto.randomUUID(),
      clientMessageId,
      request.user.id,
      body,
      request.params.id,
      request.user.role
    ]);
    let message = rows[0];
    let duplicate = false;
    if (!message) {
      const existing = await databaseRequestClient.query(`
        SELECT message_id, client_message_id, delivery_id, business_id, rider_id,
               sender_id, body, sent_at
        FROM delivery_messages
        WHERE sender_id = $1 AND client_message_id = $2
      `, [request.user.id, clientMessageId]);
      if (!existing.rows.length
        || existing.rows[0].delivery_id !== request.params.id
        || existing.rows[0].body !== body) {
        await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_message_send');
        messageSavepoint = false;
        return response.status(409).json({ error: 'This message retry identifier was already used for a different message.' });
      }
      [message] = existing.rows;
      duplicate = true;
    }
    if (duplicate) {
      await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_message_send');
      messageSavepoint = false;
      return response.status(200).json({ message, duplicate: true });
    }
    const recipientId = request.user.role === 'ADMIN' ? message.rider_id : message.business_id;
    await databaseRequestClient.query(`
      INSERT INTO dispatch_notifications
        (notification_id, recipient_id, delivery_id, notification_type, payload)
      VALUES ($1, $2, $3, 'DELIVERY_MESSAGE', $4::jsonb)
    `, [
      crypto.randomUUID(),
      recipientId,
      message.delivery_id,
      JSON.stringify({ messageId: message.message_id, senderId: request.user.id })
    ]);
    await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_message_send');
    messageSavepoint = false;
    notifyRealtimeRoom(`user:${recipientId}`, 'dispatch:message', message);
    await sendMessageBrowserPush(recipientId, message);
    return response.status(201).json({ message });
  } catch (error) {
    if (messageSavepoint) {
      try {
        await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_message_send');
        await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_message_send');
      } catch (rollbackError) {
        console.error('Could not roll back a partial delivery message:', rollbackError);
      }
    }
    console.error('Could not send authorized delivery message:', error);
    return response.status(503).json({ error: 'The delivery message could not be sent right now.' });
  }
});

async function getTwilioIceServers() {
  const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_API_KEY: apiKey, TWILIO_API_SECRET: apiSecret } = process.env;
  if (!accountSid || !apiKey || !apiSecret) {
    const error = new Error('Voice calling is not configured on the server.');
    error.status = 503;
    throw error;
  }

  const tokenUrl = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Tokens.json`;
  const authorization = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  const tokenResponse = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authorization}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ Ttl: '3600' }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!tokenResponse.ok) {
    const error = new Error('Twilio could not issue temporary voice-call credentials.');
    error.status = 503;
    throw error;
  }
  const token = await tokenResponse.json();
  if (!Array.isArray(token.ice_servers) || token.ice_servers.length === 0) {
    const error = new Error('Twilio returned no voice-call ICE servers.');
    error.status = 503;
    throw error;
  }
  return token.ice_servers.map(server => ({
    urls: server.urls,
    ...(server.username ? { username: server.username } : {}),
    ...(server.credential ? { credential: server.credential } : {})
  }));
}

async function getDispatchIceServers() {
  const xirsysConfigured = Boolean(
    process.env.XIRSYS_IDENT || process.env.XIRSYS_SECRET || process.env.XIRSYS_CHANNEL
  );
  try {
    if (xirsysConfigured) {
      return await getXirsysIceServers({
        ident: process.env.XIRSYS_IDENT,
        secret: process.env.XIRSYS_SECRET,
        channel: process.env.XIRSYS_CHANNEL
      });
    }
    return await getTwilioIceServers();
  } catch (iceError) {
    console.warn('Temporary TURN credentials are unavailable; using public STUN fallback:', iceError.message);
    return [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ];
  }
}

function driverIdFromConversationId(conversationId) {
  const match = typeof conversationId === 'string'
    ? conversationId.match(/^driver:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i)
    : null;
  return match?.[1] || null;
}

async function resolveCallContext(request) {
  const { deliveryId, supportThreadId, targetUserId } = request.body;
  const user = request.user;
  const verifiedOwner = isSuperAdmin(user)
    && sessions.get(request.cookies?.[sessionCookie])?.superAdminVerified === true;

  if (typeof deliveryId === 'string' && deliveryId) {
    const { rows } = await databaseRequestClient.query(`
      SELECT delivery.delivery_id, delivery.business_id, assignment.rider_id
      FROM dispatch_deliveries AS delivery
      JOIN delivery_assignments AS assignment
        ON assignment.delivery_id = delivery.delivery_id
       AND assignment.business_id = delivery.business_id
       AND assignment.status = 'ACTIVE'
      WHERE delivery.delivery_id = $1
        AND delivery.status NOT IN ('DELIVERED', 'FAILED', 'CANCELLED')
    `, [deliveryId]);
    if (!rows.length) return null;
    const context = rows[0];
    let recipientId;
    if (verifiedOwner) {
      recipientId = targetUserId;
      if (![context.business_id, context.rider_id].includes(recipientId)) return null;
    } else if (user.role === 'ADMIN' && context.business_id === user.id) {
      recipientId = context.rider_id;
    } else if (user.role === 'DRIVER' && context.rider_id === user.id) {
      recipientId = context.business_id;
    } else {
      return null;
    }
    return {
      deliveryId: context.delivery_id,
      supportThreadId: null,
      businessId: context.business_id,
      riderId: context.rider_id,
      callerId: user.id,
      recipientId
    };
  }

  if (typeof supportThreadId === 'string' && supportThreadId) {
    const thread = store.supportThreads.find(item => item.id === supportThreadId);
    if (!thread) {
      const businessConversation = resolveBusinessDriverConversation(supportThreadId, user, store.users);
      if (businessConversation) {
        return {
          deliveryId: null,
          supportThreadId,
          businessId: businessConversation.businessId,
          riderId: businessConversation.riderId,
          callerId: user.id,
          recipientId: businessConversation.recipientId
        };
      }
      const driverId = driverIdFromConversationId(supportThreadId);
      const driver = driverId && store.users.find(item =>
        item.id === driverId && item.role === 'DRIVER' && item.status === 'ACTIVE'
      );
      const owner = store.users.find(isSuperAdmin);
      if (!driver || !owner) return null;
      const recipientId = verifiedOwner
        ? driver.id
        : user.role === 'DRIVER' && user.id === driver.id
          ? owner.id
          : null;
      if (!recipientId) return null;
      return {
        deliveryId: null,
        supportThreadId,
        businessId: null,
        riderId: driver.id,
        callerId: user.id,
        recipientId
      };
    }
    let recipientId;
    if (verifiedOwner) {
      recipientId = thread.userId;
    } else if (['ADMIN', 'DRIVER'].includes(user.role) && thread.userId === user.id) {
      recipientId = store.users.find(isSuperAdmin)?.id;
      if (!recipientId) return null;
    } else {
      return null;
    }
    if (recipientId === user.id) return null;
    return {
      deliveryId: null,
      supportThreadId: thread.id,
      businessId: null,
      riderId: null,
      callerId: user.id,
      recipientId
    };
  }
  return null;
}

async function sendMissedCallNotification(call, client = databasePool) {
  const notificationId = crypto.randomUUID();
  const recipientId = call.caller_id;
  await client.query(`
    INSERT INTO dispatch_notifications
      (notification_id, recipient_id, delivery_id, notification_type, payload)
    VALUES ($1, $2, $3, 'MISSED_CALL', $4::jsonb)
  `, [
    notificationId,
    recipientId,
    call.delivery_id,
    JSON.stringify({ callId: call.call_id, supportThreadId: call.support_thread_id })
  ]);
  notifyRealtimeRoom(`user:${recipientId}`, 'dispatch:call:missed', {
    callId: call.call_id,
    supportThreadId: call.support_thread_id,
    deliveryId: call.delivery_id
  }, client);
  notifyRealtimeRoom(`user:${call.recipient_id}`, 'dispatch:call:missed', {
    callId: call.call_id,
    supportThreadId: call.support_thread_id,
    deliveryId: call.delivery_id
  }, client);
}

app.get('/api/dispatch/calls', requireUser, rateLimit({ limit: 120 }), async (request, response) => {
  if (!request.dispatchCallsReady) return response.status(503).json({ error: 'Voice call history is unavailable.' });
  const deliveryId = cleanText(request.query.deliveryId, 128);
  const supportThreadId = cleanText(request.query.supportThreadId, 128);
  const verifiedOwner = isSuperAdmin(request.user)
    && sessions.get(request.cookies?.[sessionCookie])?.superAdminVerified === true;
  if (isSuperAdmin(request.user) && !verifiedOwner) {
    return response.status(401).json({ error: 'Owner email verification is required.' });
  }
  if ((!deliveryId && !supportThreadId) || (deliveryId && supportThreadId)) {
    return response.status(400).json({ error: 'Choose one call conversation.' });
  }
  try {
    if (supportThreadId) {
      const thread = store.supportThreads.find(item => item.id === supportThreadId);
      if (thread) {
        if (!verifiedOwner && thread.userId !== request.user.id) {
          return response.status(403).json({ error: 'This call history is not available to your account.' });
        }
      } else if (!resolveBusinessDriverConversation(supportThreadId, request.user, store.users)) {
        const driverId = driverIdFromConversationId(supportThreadId);
        const driver = driverId && store.users.find(item =>
          item.id === driverId && item.role === 'DRIVER' && item.status === 'ACTIVE'
        );
        if (!driver || (!verifiedOwner && (request.user.role !== 'DRIVER' || driver.id !== request.user.id))) {
          return response.status(403).json({ error: 'This call history is not available to your account.' });
        }
      }
    } else if (!verifiedOwner) {
      const participant = await databaseRequestClient.query(`
        SELECT 1 FROM dispatch_deliveries AS delivery
        JOIN delivery_assignments AS assignment
          ON assignment.delivery_id = delivery.delivery_id
         AND assignment.business_id = delivery.business_id
         AND assignment.status IN ('ACTIVE', 'COMPLETED')
        WHERE delivery.delivery_id = $1 AND $2 IN (delivery.business_id, assignment.rider_id)
      `, [deliveryId, request.user.id]);
      if (!participant.rowCount) {
        return response.status(403).json({ error: 'This call history is not available to your account.' });
      }
    }
    const staleCalls = await databaseRequestClient.query(`
      UPDATE dispatch_calls
      SET status = 'MISSED', ended_at = NOW(), end_reason = 'NO_ANSWER'
      WHERE status = 'RINGING' AND created_at < NOW() - INTERVAL '45 seconds'
        AND (($1::text IS NOT NULL AND delivery_id = $1)
          OR ($2::text IS NOT NULL AND support_thread_id = $2))
      RETURNING call_id, delivery_id, support_thread_id, caller_id, recipient_id
    `, [deliveryId || null, supportThreadId || null]);
    for (const call of staleCalls.rows) await sendMissedCallNotification(call, databaseRequestClient);
    const { rows } = await databaseRequestClient.query(`
      SELECT call_id, delivery_id, support_thread_id, caller_id, recipient_id,
             status, created_at, answered_at, ended_at, end_reason
      FROM dispatch_calls
      WHERE (($1::text IS NOT NULL AND delivery_id = $1)
        OR ($2::text IS NOT NULL AND support_thread_id = $2))
        AND ($3::boolean OR $4 IN (caller_id, recipient_id))
      ORDER BY created_at DESC
      LIMIT 30
    `, [deliveryId || null, supportThreadId || null, verifiedOwner, request.user.id]);
    await databaseRequestClient.query(`
      UPDATE dispatch_notifications
      SET read_at = COALESCE(read_at, NOW())
      WHERE recipient_id = $1 AND notification_type IN ('INCOMING_CALL', 'MISSED_CALL')
        AND payload->>'callId' IN (
          SELECT call_id::text FROM dispatch_calls
          WHERE (($2::text IS NOT NULL AND delivery_id = $2)
            OR ($3::text IS NOT NULL AND support_thread_id = $3))
        )
    `, [request.user.id, deliveryId || null, supportThreadId || null]);
    response.setHeader('Cache-Control', 'private, no-store');
    return response.json({ calls: rows });
  } catch (error) {
    console.error('Could not load authorized voice call history:', error);
    return response.status(503).json({ error: 'Voice call history is temporarily unavailable.' });
  }
});

app.post('/api/dispatch/calls', requireUser, rateLimit({ limit: 20 }), async (request, response) => {
  if (!request.dispatchCallsReady) return response.status(503).json({ error: 'Voice calling is unavailable.' });
  if (!['ADMIN', 'DRIVER'].includes(request.user.role)) {
    return response.status(403).json({ error: 'This account cannot start voice calls.' });
  }
  if (isSuperAdmin(request.user)
    && sessions.get(request.cookies?.[sessionCookie])?.superAdminVerified !== true) {
    return response.status(401).json({ error: 'Owner email verification is required.' });
  }
  let callSavepoint = false;
  try {
    const context = await resolveCallContext(request);
    if (!context) return response.status(403).json({ error: 'No authorized call conversation is available.' });
    const iceServers = await getDispatchIceServers();
    const callId = crypto.randomUUID();
    await databaseRequestClient.query('SAVEPOINT dispatch_call_start');
    callSavepoint = true;
    const { rows } = await databaseRequestClient.query(`
      INSERT INTO dispatch_calls (
        call_id, delivery_id, support_thread_id, business_id, rider_id,
        caller_id, recipient_id, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'RINGING')
      RETURNING call_id, delivery_id, support_thread_id, caller_id,
                recipient_id, status, created_at
    `, [
      callId,
      context.deliveryId,
      context.supportThreadId,
      context.businessId,
      context.riderId,
      context.callerId,
      context.recipientId
    ]);
    const call = rows[0];
    await databaseRequestClient.query(`
      INSERT INTO dispatch_notifications
        (notification_id, recipient_id, delivery_id, notification_type, payload)
      VALUES ($1, $2, $3, 'INCOMING_CALL', $4::jsonb)
    `, [
      crypto.randomUUID(),
      context.recipientId,
      context.deliveryId,
      JSON.stringify({ callId, supportThreadId: context.supportThreadId, callerId: context.callerId })
    ]);
    await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_call_start');
    callSavepoint = false;
    const caller = store.users.find(item => item.id === request.user.id);
    const incomingCallNotification = {
      ...call,
      callerName: caller?.name || 'DropLag user'
    };
    notifyRealtimeRoom(`user:${context.recipientId}`, 'dispatch:call:incoming', incomingCallNotification);
    await sendBrowserPush(context.recipientId, {
      type: 'INCOMING_CALL',
      title: 'Incoming voice call',
      body: `${incomingCallNotification.callerName} is calling.`,
      tag: `call-${callId}`
    });
    const missedCallTimer = setTimeout(async () => {
      try {
        const { rows: missed } = await databasePool.query(`
          UPDATE dispatch_calls
          SET status = 'MISSED', ended_at = NOW(), end_reason = 'NO_ANSWER'
          WHERE call_id = $1 AND status = 'RINGING'
          RETURNING call_id, delivery_id, support_thread_id, caller_id, recipient_id
        `, [callId]);
        if (missed.length) await sendMissedCallNotification(missed[0]);
      } catch (error) {
        console.error('Could not expire an unanswered dispatch call:', error);
      }
    }, 45_000);
    missedCallTimer.unref();
    return response.status(201).json({ call, iceServers });
  } catch (error) {
    if (callSavepoint) {
      try {
        await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_call_start');
        await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_call_start');
      } catch (rollbackError) {
        console.error('Could not roll back a partial dispatch call:', rollbackError);
      }
    }
    if (error.status === 503) return response.status(503).json({ error: error.message });
    if (error.code === '23505') {
      return response.status(409).json({ error: 'A call is already active for this conversation.' });
    }
    console.error('Could not start authorized voice call:', error);
    return response.status(503).json({ error: 'The voice call could not be started.' });
  }
});

app.post('/api/dispatch/calls/:id/:action', requireUser, rateLimit({ limit: 60 }), async (request, response) => {
  if (!request.dispatchCallsReady) return response.status(503).json({ error: 'Voice calling is unavailable.' });
  const { id, action } = request.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    || !['accept', 'reject', 'end'].includes(action)) {
    return response.status(400).json({ error: 'The call request is invalid.' });
  }
  if (isSuperAdmin(request.user)
    && sessions.get(request.cookies?.[sessionCookie])?.superAdminVerified !== true) {
    return response.status(401).json({ error: 'Owner email verification is required.' });
  }
  let actionSavepoint = false;
  try {
    let iceServers;
    if (action === 'accept') iceServers = await getDispatchIceServers();
    await databaseRequestClient.query('SAVEPOINT dispatch_call_action');
    actionSavepoint = true;
    const { rows } = await databaseRequestClient.query(`
      UPDATE dispatch_calls
      SET status = CASE $3
            WHEN 'accept' THEN 'ACCEPTED'
            WHEN 'reject' THEN 'REJECTED'
            ELSE 'ENDED'
          END,
          answered_at = CASE WHEN $3 = 'accept' THEN NOW() ELSE answered_at END,
          ended_at = CASE WHEN $3 = 'accept' THEN NULL ELSE NOW() END,
          end_reason = CASE
            WHEN $3 = 'reject' THEN 'REJECTED'
            WHEN $3 = 'end' AND status = 'RINGING' THEN 'CANCELLED'
            WHEN $3 = 'end' THEN 'HANGUP'
            ELSE NULL
          END
      WHERE call_id = $1
        AND $2 IN (caller_id, recipient_id)
        AND (($3 IN ('accept', 'reject') AND recipient_id = $2 AND status = 'RINGING')
          OR ($3 = 'end' AND status IN ('RINGING', 'ACCEPTED')))
      RETURNING call_id, delivery_id, support_thread_id, caller_id,
                recipient_id, status, created_at, answered_at, ended_at, end_reason
    `, [id, request.user.id, action]);
    if (!rows.length) {
      await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_call_action');
      actionSavepoint = false;
      return response.status(404).json({ error: 'This call is not available to your account.' });
    }
    const call = rows[0];
    const otherParty = call.caller_id === request.user.id ? call.recipient_id : call.caller_id;
    await databaseRequestClient.query(`
      UPDATE dispatch_notifications
      SET read_at = COALESCE(read_at, NOW())
      WHERE recipient_id IN ($1, $2) AND notification_type = 'INCOMING_CALL'
        AND payload->>'callId' = $3
    `, [request.user.id, otherParty, call.call_id]);
    await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_call_action');
    actionSavepoint = false;
    const eventName = action === 'accept'
      ? 'dispatch:call:accepted'
      : action === 'reject'
        ? 'dispatch:call:rejected'
        : 'dispatch:call:ended';
    notifyRealtimeRoom(`user:${otherParty}`, eventName, { call });
    return response.json({ call, ...(iceServers ? { iceServers } : {}) });
  } catch (error) {
    if (actionSavepoint) {
      try {
        await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_call_action');
        await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_call_action');
      } catch (rollbackError) {
        console.error('Could not roll back a partial call status update:', rollbackError);
      }
    }
    if (error.status === 503) return response.status(503).json({ error: error.message });
    console.error('Could not update authorized voice call:', error);
    return response.status(503).json({ error: 'The voice call could not be updated.' });
  }
});

app.post('/api/delivery-offers/:id/accept', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a rider can accept a delivery offer.' });
  }
  if (request.dispatchSchemaReady) {
    try {
      const rider = store.users.find(item =>
        item.id === request.user.id && item.role === 'DRIVER'
      );
      const batchResult = await acceptRelationalDeliveryBatch({
        batchOfferId: request.params.id,
        rider,
        request
      });
      if (batchResult.found) {
        if (batchResult.error) {
          return response.status(batchResult.status).json({ error: batchResult.error });
        }
        return response.json(batchResult.result);
      }
    } catch (error) {
      console.error('Could not atomically accept the delivery batch:', error);
      return response.status(503).json({ error: 'The delivery batch could not be accepted right now.' });
    }
  }
  const offer = store.deliveryOffers.find(item => item.id === request.params.id);
  if (!offer || !offer.riderIds.includes(request.user.id)) {
    return response.status(404).json({ error: 'This delivery offer is no longer available to you.' });
  }
  const now = Date.now();
  if (offer.status !== 'OPEN'
    || !isRiderOfferUnexpired(offer, request.user.id, now)
    || offer.rejectedByIds.includes(request.user.id)) {
    return response.status(409).json({ error: 'This delivery offer has expired or is no longer available.' });
  }
  const stop = store.stops.find(item =>
    item.id === offer.stopId && item.ownerAdminId === offer.ownerAdminId
  );
  const rider = store.users.find(item =>
    item.id === request.user.id && item.role === 'DRIVER'
  );
  if (Array.isArray(offer.stopIds) && offer.stopIds.length > 1) {
    const routeStops = offer.stopIds.map(id => store.stops.find(item =>
      item.id === id && item.ownerAdminId === offer.ownerAdminId
    ));
    const locationUpdatedAt = new Date(rider?.locationUpdatedAt || '').getTime();
    const activeRiderStops = rider ? getActiveStoreDeliveriesForRider(rider.id) : [];
    const searchPoints = [
      { lat: stop?.pickupLat, lng: stop?.pickupLng },
      ...(offer.businessOrigin ? [offer.businessOrigin] : [])
    ];
    const withinOfferRadius = rider && searchPoints.some(point =>
      validCoordinates(point.lat, point.lng)
      && distanceInKilometers({ lat: rider.lat, lng: rider.lng }, point)
        <= Math.min(7, Number(offer.searchRadiusKm) || 5)
    );
    if (!rider || !stop || routeStops.some(routeStop => !routeStop || routeStop.assignedDriverId)
      || rider.status !== 'ACTIVE' || rider.driverProfileComplete === false
      || (rider.isAvailable !== true && activeRiderStops.length === 0)
      || rider.isTracking !== true || !validCoordinates(rider.lat, rider.lng)
      || !Number.isFinite(locationUpdatedAt) || now - locationUpdatedAt >= 90_000
      || !withinOfferRadius
      || (routeStops[0]?.requiredVehicleType
        && String(rider.vehicleType || '').toUpperCase() !== routeStops[0].requiredVehicleType)
      || !riderCanAcceptDeliveryRoute(rider, activeRiderStops, routeStops)) {
      return response.status(409).json({
        error: 'You are no longer eligible for this route. Confirm availability, location, and trip capacity.'
      });
    }

    const hadActiveDeliveries = getActiveStoreDeliveriesForRider(rider.id).length > 0;
    const acceptedDispatchStatus = rider.routeStatus === 'IN_PROGRESS'
      ? 'HEADING_TO_PICKUP'
      : 'RIDER_ACCEPTED';
    const acceptedAt = new Date().toISOString();
    const routeStopIds = new Set(offer.stopIds);
    if (!request.dispatchSchemaReady) {
      const competingRiderIds = store.deliveryOffers
        .filter(otherOffer => otherOffer.status === 'OPEN'
          && (routeStopIds.has(otherOffer.stopId)
            || otherOffer.stopIds?.some(id => routeStopIds.has(id))))
        .flatMap(otherOffer => otherOffer.riderIds.filter(riderId =>
          !otherOffer.rejectedByIds.includes(riderId)
        ));
      notifyStoreRidersOfferTaken(
        competingRiderIds,
        offer.stopId,
        rider.id,
        store.users.find(user => user.id === offer.ownerAdminId)?.orgName || 'Business'
      );
    }
    store.stops = store.stops.map(routeStop => routeStopIds.has(routeStop.id)
      ? {
        ...routeStop,
        assignedDriverId: rider.id,
        assignedAt: acceptedAt,
        acceptedAt,
        dispatchStatus: acceptedDispatchStatus,
        dispatchStatusHistory: [
          ...(Array.isArray(routeStop.dispatchStatusHistory) ? routeStop.dispatchStatusHistory : []),
          { status: 'RIDER_ACCEPTED', at: acceptedAt, riderId: rider.id },
          ...(acceptedDispatchStatus === 'RIDER_ACCEPTED'
            ? []
            : [{ status: acceptedDispatchStatus, at: acceptedAt, riderId: rider.id }])
        ]
      }
      : routeStop);
    for (const routeStop of routeStops) {
      store.deliveryAssignments.push({
        deliveryId: routeStop.id,
        offerId: offer.id,
        batchOfferId: offer.id,
        ownerAdminId: offer.ownerAdminId,
        riderId: rider.id,
        status: 'ACTIVE',
        acceptedAt
      });
    }
    offer.status = 'ACCEPTED';
    offer.acceptedRiderId = rider.id;
    offer.acceptedAt = acceptedAt;
    store.deliveryOffers = store.deliveryOffers.map(otherOffer =>
      otherOffer.id !== offer.id
        && (routeStopIds.has(otherOffer.stopId)
          || otherOffer.stopIds?.some(id => routeStopIds.has(id)))
        && otherOffer.status === 'OPEN'
        ? { ...otherOffer, status: 'CLOSED' }
        : otherOffer
    );
    rider.routeStatus = hadActiveDeliveries ? rider.routeStatus : 'ACCEPTED';
    rider.routeStopCount = getActiveStoreDeliveriesForRider(rider.id).length;
    rider.routeUpdatedAt = acceptedAt;
    let routeSequenceWarning = '';
    try {
      await updateDriverRouteSequence(rider.id, request);
    } catch (error) {
      routeSequenceWarning = error.message;
      console.warn('Grouped delivery accepted, but its road route could not be calculated:', error.message);
      store.stops = store.stops.map(routeStop => routeStopIds.has(routeStop.id)
        ? {
          ...routeStop,
          routeSequence: offer.stopIds.indexOf(routeStop.id) + 1,
          routeOrder: offer.stopIds.indexOf(routeStop.id) + 1,
          routeSequenceStatus: 'UNAVAILABLE',
          routeSequenceError: routeSequenceWarning,
          routeSequenceUpdatedAt: acceptedAt
        }
        : routeStop);
    }
    const acceptedStops = offer.stopIds.map(id => store.stops.find(routeStop => routeStop.id === id));
    emitRouteUpdated(rider.id, acceptedStops, acceptedAt);
    writeStore();
    return response.json({
      stop: acceptedStops[0],
      stops: acceptedStops,
      rider: publicUser(rider),
      ...(routeSequenceWarning ? { routeSequenceWarning } : {})
    });
  }
  if (!stop || stop.assignedDriverId) {
    return response.status(409).json({ error: 'Another rider has already accepted this delivery.' });
  }
  const locationUpdatedAt = new Date(rider?.locationUpdatedAt || '').getTime();
  const activeRiderStops = rider ? getActiveStoreDeliveriesForRider(rider.id) : [];
  const searchPoints = [
    { lat: stop.pickupLat, lng: stop.pickupLng },
    ...(offer.businessOrigin ? [offer.businessOrigin] : [])
  ];
  const offerRadiusKm = Number.isFinite(offer.searchRadiusKm)
    ? Math.min(7, offer.searchRadiusKm)
    : 5;
  const isWithinOfferRadius = rider && searchPoints.some(point =>
    distanceInKilometers({ lat: rider.lat, lng: rider.lng }, point) <= offerRadiusKm
  );
  if (!rider || rider.status !== 'ACTIVE'
    || (rider.isAvailable !== true && activeRiderStops.length === 0)
    || rider.driverProfileComplete === false
    || !rider.isTracking || !validCoordinates(rider.lat, rider.lng)
    || !Number.isFinite(locationUpdatedAt) || now - locationUpdatedAt >= 90_000
    || (stop.requiredVehicleType
      && String(rider.vehicleType || '').toUpperCase() !== stop.requiredVehicleType)
    || !riderCanAcceptDeliveryRoute(rider, activeRiderStops, [stop])
    || !isWithinOfferRadius) {
    return response.status(409).json({
      error: 'You are no longer eligible for this offer. Confirm availability and live location, then check for another delivery.'
    });
  }

  try {
    const assignmentCreated = await claimDeliveryAssignment({
      deliveryId: stop.id,
      offerId: offer.id,
      ownerAdminId: offer.ownerAdminId,
      riderId: rider.id,
      relational: request.dispatchSchemaReady === true
    });
    if (!assignmentCreated) {
      return response.status(409).json({ error: 'Another rider has already accepted this delivery.' });
    }

    const acceptedAt = new Date().toISOString();
    const acceptedDispatchStatus = rider.routeStatus === 'IN_PROGRESS'
      ? 'HEADING_TO_PICKUP'
      : 'RIDER_ACCEPTED';
    if (!request.dispatchSchemaReady) {
      const competingRiderIds = store.deliveryOffers
        .filter(otherOffer => otherOffer.status === 'OPEN'
          && otherOffer.stopId === stop.id)
        .flatMap(otherOffer => otherOffer.riderIds.filter(riderId =>
          !otherOffer.rejectedByIds.includes(riderId)
        ));
      notifyStoreRidersOfferTaken(
        competingRiderIds,
        stop.id,
        rider.id,
        store.users.find(user => user.id === offer.ownerAdminId)?.orgName || 'Business'
      );
    }
    if (request.dispatchSchemaReady && acceptedDispatchStatus !== 'RIDER_ACCEPTED') {
      await databaseRequestClient.query(`
        UPDATE dispatch_deliveries
        SET status = $2, updated_at = NOW()
        WHERE delivery_id = $1 AND business_id = $3
      `, [stop.id, acceptedDispatchStatus, offer.ownerAdminId]);
      await databaseRequestClient.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, $2, $3)
      `, [stop.id, acceptedDispatchStatus, rider.id]);
    }
    stop.assignedDriverId = rider.id;
    stop.assignedAt = acceptedAt;
    stop.acceptedAt = acceptedAt;
    stop.dispatchStatus = acceptedDispatchStatus;
    stop.dispatchStatusHistory = [
      ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
      { status: 'RIDER_ACCEPTED', at: acceptedAt, riderId: rider.id },
      ...(acceptedDispatchStatus === 'RIDER_ACCEPTED'
        ? []
        : [{ status: acceptedDispatchStatus, at: acceptedAt, riderId: rider.id }])
    ];
    offer.status = 'ACCEPTED';
    offer.acceptedRiderId = rider.id;
    offer.acceptedAt = acceptedAt;
    store.deliveryOffers = store.deliveryOffers.map(otherOffer =>
      otherOffer.stopId === stop.id && otherOffer.id !== offer.id && otherOffer.status === 'OPEN'
        ? { ...otherOffer, status: 'CLOSED' }
        : otherOffer
    );
    if (usesDatabase) {
      store.deliveryAssignments.push({
        deliveryId: stop.id,
        offerId: offer.id,
        ownerAdminId: offer.ownerAdminId,
        riderId: rider.id,
        acceptedAt
      });
    }
    const hadActiveDeliveries = getActiveStoreDeliveriesForRider(rider.id).length > 1;
    rider.routeStatus = hadActiveDeliveries ? rider.routeStatus : 'ACCEPTED';
    rider.routeStopCount = getActiveStoreDeliveriesForRider(rider.id).length;
    rider.routeUpdatedAt = acceptedAt;
    let routeSequenceWarning = '';
    try {
      await updateDriverRouteSequence(rider.id, request);
    } catch (error) {
      routeSequenceWarning = error.message;
      console.warn('Delivery accepted, but its road route could not be calculated:', error.message);
      store.stops = store.stops.map(item => item.id === stop.id
        ? {
          ...item,
          routeSequence: 1,
          routeOrder: 1,
          routeSequenceStatus: 'UNAVAILABLE',
          routeSequenceError: routeSequenceWarning,
          routeSequenceUpdatedAt: acceptedAt,
          routeStartLocation: validCoordinates(rider.lat, rider.lng)
            ? { lat: rider.lat, lng: rider.lng }
            : null,
          routeCurrentOrigin: validCoordinates(rider.lat, rider.lng)
            ? { lat: rider.lat, lng: rider.lng }
            : null
        }
        : item);
      const acceptedStop = store.stops.find(item => item.id === stop.id);
      emitRouteUpdated(rider.id, [acceptedStop], acceptedAt);
      writeStore();
    }
    writeStore();
    const acceptedStop = store.stops.find(item => item.id === stop.id);
    return response.json({
      stop: acceptedStop,
      rider: publicUser(rider),
      ...(routeSequenceWarning ? { routeSequenceWarning } : {})
    });
  } catch (error) {
    console.error('Could not atomically assign the delivery offer:', error);
    return response.status(503).json({ error: 'The delivery could not be assigned because the database is temporarily unavailable.' });
  }
});

app.post('/api/delivery-offers/:id/reject', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a rider can reject a delivery offer.' });
  }
  if (request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(`
        UPDATE delivery_batch_offers
        SET status = 'REJECTED'
        WHERE batch_offer_id::text = $1 AND rider_id = $2
          AND status = 'PENDING' AND (expires_at IS NULL OR expires_at > NOW())
        RETURNING batch_offer_id
      `, [request.params.id, request.user.id]);
      if (rows.length) return response.json({ ok: true });
    } catch (error) {
      console.error('Could not reject the delivery batch offer:', error);
      return response.status(503).json({ error: 'The delivery batch offer could not be updated right now.' });
    }
  }
  const offer = store.deliveryOffers.find(item =>
    item.id === request.params.id && item.riderIds.includes(request.user.id)
  );
  if (!offer || offer.status !== 'OPEN'
    || !isRiderOfferUnexpired(offer, request.user.id)) {
    return response.status(409).json({ error: 'This delivery offer is no longer available.' });
  }
  if (request.dispatchSchemaReady) {
    try {
      const { rowCount } = await databaseRequestClient.query(`
        UPDATE dispatch_offers
        SET status = 'REJECTED', responded_at = NOW()
        WHERE batch_id = $1::uuid AND rider_id = $2
          AND status = 'PENDING' AND (expires_at IS NULL OR expires_at > NOW())
      `, [request.params.id, request.user.id]);
      if (rowCount !== 1) {
        return response.status(409).json({ error: 'This delivery offer is no longer available.' });
      }
    } catch (error) {
      console.error('Could not reject the delivery offer:', error);
      return response.status(503).json({ error: 'The delivery offer could not be updated right now.' });
    }
  }
  offer.rejectedByIds = [...new Set([...offer.rejectedByIds, request.user.id])];
  if (offer.rejectedByIds.length >= offer.riderIds.length) offer.status = 'REJECTED';
  writeStore();
  return response.json({ ok: true });
});

app.post('/api/stops/:id/assignment/cancel', requireUser, async (request, response) => {
  const stop = store.stops.find(item => item.id === request.params.id);
  if (!stop) return response.status(404).json({ error: 'Delivery not found.' });
  const isBusinessOwner = request.user.role === 'ADMIN' && stop.ownerAdminId === request.user.id;
  const isAssignedRider = request.user.role === 'DRIVER' && stop.assignedDriverId === request.user.id;
  if (!isBusinessOwner && !isAssignedRider) {
    return response.status(403).json({ error: 'You are not authorized to cancel this assignment.' });
  }
  if (!stop.assignedDriverId) {
    return response.status(409).json({ error: 'This delivery has no active rider assignment.' });
  }
  if (['DELIVERED', 'FAILED', 'CANCELLED'].includes(dispatchStatusFromStop(stop))) {
    return response.status(409).json({ error: 'A completed or terminal delivery cannot be reassigned.' });
  }

  const riderId = stop.assignedDriverId;
  const assignment = store.deliveryAssignments.find(item =>
    item.deliveryId === stop.id && item.riderId === riderId
    && !['CANCELLED', 'COMPLETED', 'REASSIGNED'].includes(item.status)
  );
  if (usesDatabase && !request.dispatchSchemaReady) {
    return response.status(409).json({
      error: 'Safe assignment release requires the dispatch schema migration before it can be enabled.'
    });
  }
  if (request.dispatchSchemaReady) {
    try {
      const { rows } = await databaseRequestClient.query(`
        UPDATE delivery_assignments
        SET status = 'CANCELLED', ended_at = NOW(), end_reason = 'CANCELLED_BY_PARTY'
        WHERE delivery_id = $1 AND rider_id = $2 AND status = 'ACTIVE'
        RETURNING assignment_id
      `, [stop.id, riderId]);
      if (rows.length !== 1) {
        return response.status(409).json({ error: 'This delivery no longer has an active assignment.' });
      }
      await databaseRequestClient.query(`
        INSERT INTO delivery_assignment_history
          (assignment_id, delivery_id, event_type, actor_id, details)
        VALUES ($1, $2, 'CANCELLED', $3, $4::jsonb)
      `, [
        rows[0].assignment_id,
        stop.id,
        request.user.id,
        JSON.stringify({ reason: 'CANCELLED_BY_PARTY' })
      ]);
      await databaseRequestClient.query(`
        UPDATE dispatch_offers
        SET status = 'CANCELLED', responded_at = NOW()
        WHERE delivery_id = $1 AND status IN ('PENDING', 'ACCEPTED')
      `, [stop.id]);
      await databaseRequestClient.query(`
        UPDATE dispatch_deliveries SET status = 'UNASSIGNED', updated_at = NOW()
        WHERE delivery_id = $1 AND business_id = $2
      `, [stop.id, stop.ownerAdminId]);
      await databaseRequestClient.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, 'UNASSIGNED', $2)
      `, [stop.id, request.user.id]);
    } catch (error) {
      console.error('Could not cancel the delivery assignment:', error);
      return response.status(503).json({ error: 'The delivery assignment could not be released right now.' });
    }
  }

  const cancelledAt = new Date().toISOString();
  stop.lastAssignedDriverId = riderId;
  stop.assignedDriverId = '';
  stop.assignedAt = null;
  stop.acceptedAt = null;
  stop.dispatchStatus = 'UNASSIGNED';
  stop.routeSequenceStatus = stop.routeSequence ? 'CANCELLED' : stop.routeSequenceStatus;
  stop.routeOrder = null;
  stop.routeCurrentOrigin = null;
  stop.routeLegGeometry = null;
  stop.dispatchStatusHistory = [
    ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
    { status: 'UNASSIGNED', at: cancelledAt, riderId }
  ];
  if (assignment) {
    assignment.status = 'CANCELLED';
    assignment.endedAt = cancelledAt;
    assignment.endReason = 'CANCELLED_BY_PARTY';
  }
  store.deliveryOffers = store.deliveryOffers.map(offer =>
    offer.stopId === stop.id && ['OPEN', 'ACCEPTED'].includes(offer.status)
      ? { ...offer, status: 'CLOSED' }
      : offer
  );
  const rider = store.users.find(user => user.id === riderId && user.role === 'DRIVER');
  if (rider) {
    const remainingStops = store.stops.filter(item =>
      item.assignedDriverId === riderId && !['DELIVERED', 'FAILED', 'UNDELIVERED', 'CANCELLED']
        .includes(String(item.status || '').toUpperCase())
    );
    rider.routeStopCount = remainingStops.length;
    if (remainingStops.length === 0) rider.routeStatus = 'IDLE';
    rider.routeUpdatedAt = cancelledAt;
  }
  let routeSequenceWarning = '';
  if (rider && store.stops.some(item => isPendingRouteStop(item, riderId))) {
    try {
      await updateDriverRouteSequence(riderId, request, { preserveSequence: true });
    } catch (error) {
      routeSequenceWarning = error.message;
      console.warn('Assignment cancelled, but the remaining route could not be recalculated:', error.message);
      markRouteSequenceUnavailable(riderId, routeSequenceWarning);
    }
  }
  writeStore();
  return response.json({
    ok: true,
    deliveryStatus: 'UNASSIGNED',
    ...(routeSequenceWarning ? { routeSequenceWarning } : {})
  });
});

app.put('/api/stops', requireUser, async (request, response) => {
  const incomingStops = Array.isArray(request.body) ? request.body : request.body?.stops;
  if (!Array.isArray(incomingStops) || incomingStops.length > 500) {
    return response.status(400).json({ error: 'The route stop list is invalid.' });
  }
  const ownerAdminId = request.user.role === 'ADMIN' ? request.user.id : request.user.ownerAdminId;
  if (!ownerAdminId) return response.status(403).json({ error: 'This account has no fleet owner.' });

  for (const stop of incomingStops) {
    const quoteToken = typeof stop.pricingQuoteToken === 'string' ? stop.pricingQuoteToken : '';
    if (!quoteToken) continue;
    const validatedQuote = verifyPricingQuote(quoteToken, request.user.id);
    if (!validatedQuote) {
      return response.status(400).json({ error: 'The delivery price quote has expired or is invalid. Please request a fresh estimate before saving this delivery.' });
    }
    const expectedPrice = Number(stop.estimatedPriceNgn);
    const expectedDistance = Number(stop.routeDistanceKm);
    const expectedDuration = Number(stop.routeDurationMinutes);
    const quoteCurrency = cleanText(stop.pricingCurrency, 3).toUpperCase();
    if (!Number.isFinite(expectedPrice)
      || Math.round(expectedPrice * 100) !== Math.round(Number(validatedQuote.price) * 100)
      || !Number.isFinite(expectedDistance)
      || Math.abs(expectedDistance - Number(validatedQuote.distanceKm)) > 0.01
      || !Number.isFinite(expectedDuration)
      || Math.abs(expectedDuration - Number(validatedQuote.durationMinutes)) > 0.5
      || quoteCurrency !== cleanText(validatedQuote.currency, 3).toUpperCase()
      || Number(stop.pricingRuleVersion) !== Number(validatedQuote.ruleVersion)) {
      return response.status(400).json({ error: 'The delivery price quote does not match the current route. Please request a fresh estimate before confirming this delivery.' });
    }
  }

  const previousFleetStops = store.stops.filter(stop =>
    request.user.role === 'DRIVER'
      ? stop.assignedDriverId === request.user.id
      : stop.ownerAdminId === ownerAdminId
  );
  const previousFleetStopIds = new Set(previousFleetStops.map(stop => stop.id));
  const otherStops = store.stops.filter(stop => !previousFleetStopIds.has(stop.id));
  const previousStopsById = new Map(previousFleetStops.map(stop => [stop.id, stop]));
  const ownedDrivers = store.users.filter(user => user.role === 'DRIVER' && user.ownerAdminId === ownerAdminId);
  const allowedDriverIds = new Set(ownedDrivers.map(driver => driver.id));
  if (request.user.role === 'DRIVER') allowedDriverIds.add(request.user.id);

  const sanitizedStops = [];
  for (const stop of incomingStops) {
    if (!stop || typeof stop.id !== 'string' || typeof stop.name !== 'string'
      || typeof stop.address !== 'string' || typeof stop.status !== 'string') {
      return response.status(400).json({ error: 'A route stop is missing required fields.' });
    }
    if (stop.assignedDriverId && !allowedDriverIds.has(stop.assignedDriverId)) {
      return response.status(403).json({ error: 'A route cannot be assigned outside your fleet.' });
    }
    const previousStop = previousStopsById.get(stop.id);
    if (previousStop?.deliveryVerificationRequired
      && dispatchStatusFromStop(previousStop) !== 'DELIVERED'
      && (stop.status === 'DELIVERED' || stop.dispatchStatus === 'DELIVERED')) {
      return response.status(409).json({
        error: 'Use the delivery proof form and enter the recipient code to complete this delivery.'
      });
    }
    const newAdminStop = request.user.role === 'ADMIN' && !previousStop;
    const receiverPhone = newAdminStop
      ? normalizeRecipientPhone(stop.receiverPhone)
      : stop.receiverPhone;
    const receiverEmail = newAdminStop
      ? cleanText(stop.receiverEmail, 254).toLowerCase()
      : '';
    if (newAdminStop && !request.deliveryVerificationReady) {
      return response.status(503).json({
        error: 'Delivery verification is unavailable until its database migration has been applied.'
      });
    }
    if (newAdminStop && !receiverPhone) {
      return response.status(400).json({
        error: 'Enter a valid receiver phone number for every new delivery.'
      });
    }
    if (newAdminStop && receiverEmail && !validEmail(receiverEmail)) {
      return response.status(400).json({
        error: 'Enter a valid receiver email address or leave it blank.'
      });
    }
    const requiredVehicleType = cleanText(
      stop.requiredVehicleType ?? previousStop?.requiredVehicleType ?? '',
      32
    ).toUpperCase();
    if (requiredVehicleType && !['CAR', 'MOTORCYCLE', 'BICYCLE'].includes(requiredVehicleType)) {
      return response.status(400).json({ error: 'Choose a supported delivery vehicle type.' });
    }
    if (request.user.role === 'ADMIN'
      && stop.assignedDriverId
      && stop.assignedDriverId !== previousStop?.assignedDriverId) {
      return response.status(409).json({
        error: 'Drivers must accept a delivery offer before assignment. Send an offer to the selected driver instead.'
      });
    }
    if (request.user.role === 'DRIVER'
      && (!previousStop || previousStop.assignedDriverId !== request.user.id || stop.assignedDriverId !== request.user.id)) {
      return response.status(403).json({ error: 'Drivers can only update deliveries assigned to them.' });
    }
    const hasAtomicAssignment = store.deliveryAssignments.some(assignment => assignment.deliveryId === stop.id);
    const isAcceptedDispatch = previousStop?.assignedDriverId && (
      hasAtomicAssignment
      || ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'HEADING_TO_DESTINATION', 'DELIVERED'].includes(previousStop.dispatchStatus)
    );
    const sanitizedStop = {
      ...stop,
      ...(newAdminStop ? { receiverPhone, receiverEmail } : {}),
      deliveryVerificationRequired: previousStop?.deliveryVerificationRequired === true || newAdminStop,
      ...(newAdminStop ? { deliveryVerificationCodeLength: 4 } : {}),
      requiredVehicleType: requiredVehicleType || null,
      ownerAdminId: request.user.role === 'DRIVER' ? previousStop.ownerAdminId : ownerAdminId
    };
    for (const field of [
      'lastAssignedDriverId',
      'historicalRiderLinkedAt',
      'historicalRiderLinkedBy',
      'deliveryVerificationCodeLength'
    ]) {
      if (previousStop && Object.hasOwn(previousStop, field)) sanitizedStop[field] = previousStop[field];
      else delete sanitizedStop[field];
    }
    if (newAdminStop) sanitizedStop.deliveryVerificationCodeLength = 4;
    if (previousStop) {
      for (const field of [
        'routeSequence', 'routeOrder', 'routePlanId', 'routeSequenceStatus',
        'routeSequenceError', 'routeSequenceUpdatedAt', 'routeStartLocation',
        'routeCurrentOrigin', 'routeLegGeometry', 'routeDistanceKm',
        'routeDurationMinutes'
      ]) {
        if (Object.hasOwn(previousStop, field)) sanitizedStop[field] = previousStop[field];
        else delete sanitizedStop[field];
      }
      if (request.user.role === 'ADMIN'
        && stop.routePlanId
        && stop.routePlanId === previousStop.routePlanId
        && Number.isInteger(stop.routeOrder)
        && stop.routeOrder > 0) {
        sanitizedStop.routeOrder = stop.routeOrder;
      }
    }
    if (isAcceptedDispatch) {
      sanitizedStop.assignedDriverId = previousStop.assignedDriverId;
      sanitizedStop.assignedAt = previousStop.assignedAt;
      sanitizedStop.acceptedAt = previousStop.acceptedAt;
      sanitizedStop.pickedUpAt = previousStop.pickedUpAt;
      sanitizedStop.pickupAddress = previousStop.pickupAddress;
      sanitizedStop.pickupLat = previousStop.pickupLat;
      sanitizedStop.pickupLng = previousStop.pickupLng;
      sanitizedStop.dispatchStatusHistory = previousStop.dispatchStatusHistory || [];
      if (request.user.role === 'ADMIN') {
        sanitizedStop.status = previousStop.status;
        sanitizedStop.dispatchStatus = previousStop.dispatchStatus;
      } else if (stop.assignedDriverId !== request.user.id) {
        return response.status(403).json({ error: 'Drivers can only update their own accepted delivery.' });
      } else if (previousStop.dispatchStatus === 'DELIVERED') {
        sanitizedStop.status = 'DELIVERED';
        sanitizedStop.dispatchStatus = 'DELIVERED';
        sanitizedStop.deliveredAt = previousStop.deliveredAt;
      } else if (stop.status === 'DELIVERED') {
        sanitizedStop.dispatchStatus = 'DELIVERED';
        sanitizedStop.deliveredAt = stop.deliveredAt || new Date().toISOString();
        sanitizedStop.dispatchStatusHistory = [
          ...sanitizedStop.dispatchStatusHistory,
          { status: 'DELIVERED', at: sanitizedStop.deliveredAt, riderId: request.user.id }
        ];
      } else {
        sanitizedStop.dispatchStatus = previousStop.dispatchStatus;
      }
    }
    sanitizedStops.push(sanitizedStop);
  }

  const omittedAcceptedStops = previousFleetStops.filter(stop =>
    stop.assignedDriverId
    && (store.deliveryAssignments.some(assignment => assignment.deliveryId === stop.id)
      || ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'HEADING_TO_DESTINATION'].includes(stop.dispatchStatus))
    && !sanitizedStops.some(item => item.id === stop.id)
  );
  if (request.user.role === 'ADMIN') {
    sanitizedStops.push(...omittedAcceptedStops);
  } else if (omittedAcceptedStops.some(stop => stop.assignedDriverId === request.user.id)) {
    return response.status(403).json({ error: 'Accepted deliveries cannot be removed from a rider route.' });
  }

  store.stops = [...otherStops, ...sanitizedStops];
  const newlyAssignedStopIds = new Set(store.stops
    .filter(stop => stop.ownerAdminId === ownerAdminId && stop.assignedDriverId)
    .map(stop => stop.id));
  store.deliveryOffers = store.deliveryOffers.map(offer =>
    offer.ownerAdminId === ownerAdminId
      && offer.status === 'OPEN'
      && newlyAssignedStopIds.has(offer.stopId)
      ? { ...offer, status: 'CLOSED' }
      : offer
  );
  const retainedStopIds = new Set(store.stops.map(stop => stop.id));
  store.deliveryOffers = store.deliveryOffers.map(offer =>
    offer.ownerAdminId === ownerAdminId && offer.status === 'OPEN' && !retainedStopIds.has(offer.stopId)
      ? { ...offer, status: 'CLOSED' }
      : offer
  );

  for (const driver of request.user.role === 'DRIVER' ? [request.user] : ownedDrivers) {
    const driverStops = store.stops.filter(stop =>
      stop.assignedDriverId === driver.id
      && (request.user.role === 'DRIVER' || stop.ownerAdminId === ownerAdminId)
    );
    const activeDriverStops = getActiveStoreDeliveriesForRider(driver.id);
    const previousDriverStopIds = new Set(previousFleetStops
      .filter(stop => stop.assignedDriverId === driver.id)
      .map(stop => stop.id));
    const routeAssignmentChanged = request.user.role === 'ADMIN'
      && (driverStops.length !== previousDriverStopIds.size
        || driverStops.some(stop => !previousDriverStopIds.has(stop.id)));
    const routeStopCount = activeDriverStops.length;
    driver.routeStopCount = routeStopCount;
    if (routeStopCount > 0 && driver.routeStatus === 'IDLE') {
      driver.routeStatus = 'PENDING';
      driver.routeUpdatedAt = new Date().toISOString();
    } else if (routeStopCount === 0 && driver.routeStatus !== 'IDLE') {
      driver.routeStatus = 'IDLE';
      driver.routeUpdatedAt = new Date().toISOString();
    } else if (routeStopCount > 0 && routeAssignmentChanged
      && !['ACCEPTED', 'IN_PROGRESS'].includes(driver.routeStatus)) {
      driver.routeStatus = 'PENDING';
      driver.routeUpdatedAt = new Date().toISOString();
    }
  }
  if (request.dispatchSchemaReady) {
    try {
      for (const stop of sanitizedStops) await syncDispatchDelivery(databaseRequestClient, stop);
    } catch (error) {
      console.error('Could not synchronize dispatch deliveries:', error);
      return response.status(503).json({ error: 'The delivery route could not be saved right now.' });
    }
  }
  writeStore();
  const users = store.users.filter(user =>
    user.id === ownerAdminId || user.ownerAdminId === ownerAdminId
    || (user.role === 'DRIVER' && store.stops.some(stop =>
      stop.ownerAdminId === ownerAdminId
      && stop.assignedDriverId === user.id
      && ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION']
        .includes(dispatchStatusFromStop(stop))
    ))
  );
  return response.json({ stops: sanitizedStops, users: users.map(user => publicUserForViewer(user, request.user)) });
});

app.patch('/api/users/me/availability', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only driver accounts can change rider availability.' });
  }
  if (typeof request.body.isAvailable !== 'boolean') {
    return response.status(400).json({ error: 'The rider availability value is invalid.' });
  }
  const driver = store.users.find(user => user.id === request.user.id && user.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver account not found.' });
  if (request.body.isAvailable && driver.status !== 'ACTIVE') {
    return response.status(403).json({ error: 'Your driver account must be approved before going online.' });
  }
  if (request.body.isAvailable && driver.driverProfileComplete === false) {
    return response.status(403).json({ error: 'Complete your driver profile before going online.' });
  }

  driver.isAvailable = request.body.isAvailable;
  driver.availabilityUpdatedAt = new Date().toISOString();
  if (request.dispatchSchemaReady) {
    try {
      await databaseRequestClient.query(`
        INSERT INTO rider_dispatch_profiles
          (rider_id, is_active, is_available, vehicle_type, zone_id, max_package_size,
           max_package_weight_kg, max_package_count, accepts_cross_business_batches, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
        ON CONFLICT (rider_id)
        DO UPDATE SET is_active = EXCLUDED.is_active,
          is_available = EXCLUDED.is_available,
          vehicle_type = EXCLUDED.vehicle_type,
          zone_id = EXCLUDED.zone_id,
          max_package_size = EXCLUDED.max_package_size,
          max_package_weight_kg = EXCLUDED.max_package_weight_kg,
          max_package_count = EXCLUDED.max_package_count,
          accepts_cross_business_batches = EXCLUDED.accepts_cross_business_batches,
          updated_at = NOW()
      `, [
        driver.id, driver.status === 'ACTIVE', driver.isAvailable, driver.vehicleType || null,
        driver.zone || null, driver.maxPackageSize || null, driver.maxPackageWeightKg || null,
        driver.maxPackageCount || null, driver.acceptsCrossBusinessBatches === true
      ]);
    } catch (error) {
      console.error('Could not update structured rider availability:', error);
      return response.status(503).json({ error: 'Rider availability could not be updated right now.' });
    }
  }
  writeStore();
  return response.json({ user: publicUserForViewer(driver, request.user) });
});

app.patch('/api/users/me/dispatch-profile', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only a rider can update dispatch capacity and consent.' });
  }
  if (request.user.driverProfileComplete === false) {
    return response.status(403).json({ error: 'Complete your driver profile before updating dispatch capacity.' });
  }
  const { maxPackageCount, maxPackageWeightKg, maxPackageSize, acceptsCrossBusinessBatches } = request.body;
  const validSizes = new Set(['SMALL', 'MEDIUM', 'LARGE']);
  if ((maxPackageCount !== null && (!Number.isInteger(maxPackageCount) || maxPackageCount < 1 || maxPackageCount > 100))
    || (maxPackageWeightKg !== null && (!Number.isFinite(maxPackageWeightKg) || maxPackageWeightKg <= 0 || maxPackageWeightKg > 1000))
    || (maxPackageSize !== null && !validSizes.has(maxPackageSize))
    || typeof acceptsCrossBusinessBatches !== 'boolean') {
    return response.status(400).json({ error: 'Enter valid package capacity values and explicit cross-business consent.' });
  }
  const rider = store.users.find(user => user.id === request.user.id && user.role === 'DRIVER');
  if (!rider) return response.status(404).json({ error: 'Rider account not found.' });
  Object.assign(rider, {
    maxPackageCount,
    maxPackageWeightKg,
    maxPackageSize,
    acceptsCrossBusinessBatches
  });
  if (!request.dispatchSchemaReady) {
    writeStore();
    return response.json({ user: publicUserForViewer(rider, request.user) });
  }
  try {
    await databaseRequestClient.query(`
      INSERT INTO rider_dispatch_profiles (
        rider_id, is_active, is_available, vehicle_type, zone_id, max_package_size,
        max_package_weight_kg, max_package_count, accepts_cross_business_batches, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
      ON CONFLICT (rider_id)
      DO UPDATE SET
        is_active = EXCLUDED.is_active,
        is_available = EXCLUDED.is_available,
        vehicle_type = EXCLUDED.vehicle_type,
        zone_id = EXCLUDED.zone_id,
        max_package_size = EXCLUDED.max_package_size,
        max_package_weight_kg = EXCLUDED.max_package_weight_kg,
        max_package_count = EXCLUDED.max_package_count,
        accepts_cross_business_batches = EXCLUDED.accepts_cross_business_batches,
        updated_at = NOW()
    `, [
      rider.id, rider.status === 'ACTIVE', rider.isAvailable === true, rider.vehicleType || null,
      rider.zone || null, maxPackageSize, maxPackageWeightKg, maxPackageCount, acceptsCrossBusinessBatches
    ]);
  } catch (error) {
    console.error('Could not update rider dispatch capacity and consent:', error);
    return response.status(503).json({ error: 'Rider dispatch profile could not be saved right now.' });
  }
  writeStore();
  return response.json({ user: publicUserForViewer(rider, request.user) });
});

app.get('/api/dispatch/business-preferences', requireUser, requireAdmin, async (request, response) => {
  const business = store.users.find(user =>
    user.id === request.user.id && user.role === 'ADMIN'
  );
  if (!business) return response.status(404).json({ error: 'Business account not found.' });
  if (!request.dispatchSchemaReady) {
    return response.json({
      allowsCrossBusinessBatch: business.allowsCrossBusinessBatch === true,
      pickupRadiusKm: normalizedPickupRadius(business.pickupRadiusKm)
    });
  }
  try {
    const { rows } = await databaseRequestClient.query(`
      SELECT allows_cross_business_batch, pickup_radius_km
      FROM dispatch_business_batch_preferences
      WHERE business_id = $1
    `, [request.user.id]);
    return response.json({
      allowsCrossBusinessBatch: rows[0]?.allows_cross_business_batch === true,
      pickupRadiusKm: normalizedPickupRadius(rows[0]?.pickup_radius_km)
    });
  } catch (error) {
    console.error('Could not load business dispatch preferences:', error);
    return response.status(503).json({ error: 'Business dispatch preferences are temporarily unavailable.' });
  }
});

app.patch('/api/dispatch/business-preferences', requireUser, requireAdmin, async (request, response) => {
  const hasConsent = Object.hasOwn(request.body, 'allowsCrossBusinessBatch');
  const hasPickupRadius = Object.hasOwn(request.body, 'pickupRadiusKm');
  if ((!hasConsent && !hasPickupRadius)
    || (hasConsent && typeof request.body.allowsCrossBusinessBatch !== 'boolean')) {
    return response.status(400).json({ error: 'Provide a valid dispatch preference to update.' });
  }
  if (hasPickupRadius
    && (!Number.isInteger(request.body.pickupRadiusKm)
      || !PICKUP_RADIUS_OPTIONS_KM.has(request.body.pickupRadiusKm))) {
    return response.status(400).json({ error: 'Pickup radius must be 3, 5, 7, or 10 kilometres.' });
  }
  const business = store.users.find(user =>
    user.id === request.user.id && user.role === 'ADMIN'
  );
  if (!business) return response.status(404).json({ error: 'Business account not found.' });
  if (request.dispatchSchemaReady) {
    try {
      await databaseRequestClient.query(`
        INSERT INTO dispatch_business_batch_preferences
          (business_id, allows_cross_business_batch, pickup_radius_km)
        VALUES ($1, COALESCE($2, FALSE), COALESCE($3, 7))
        ON CONFLICT (business_id)
        DO UPDATE SET
          allows_cross_business_batch = COALESCE($2,
            dispatch_business_batch_preferences.allows_cross_business_batch),
          pickup_radius_km = COALESCE($3,
            dispatch_business_batch_preferences.pickup_radius_km),
          updated_at = NOW()
      `, [
        request.user.id,
        hasConsent ? request.body.allowsCrossBusinessBatch : null,
        hasPickupRadius ? request.body.pickupRadiusKm : null
      ]);
    } catch (error) {
      console.error('Could not update business dispatch preferences:', error);
      return response.status(503).json({ error: 'Business dispatch preferences could not be saved.' });
    }
  }
  if (hasConsent) business.allowsCrossBusinessBatch = request.body.allowsCrossBusinessBatch;
  if (hasPickupRadius) business.pickupRadiusKm = request.body.pickupRadiusKm;
  writeStore();
  return response.json({
    allowsCrossBusinessBatch: business.allowsCrossBusinessBatch === true,
    pickupRadiusKm: normalizedPickupRadius(business.pickupRadiusKm)
  });
});

app.patch('/api/users/me/location', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only driver accounts can share live location.' });
  }
  const { lat, lng, speed, heading, isTracking } = request.body;
  if (typeof isTracking !== 'boolean'
    || (isTracking && (!Number.isFinite(lat) || lat < -90 || lat > 90
      || !Number.isFinite(lng) || lng < -180 || lng > 180
      || !Number.isFinite(speed) || speed < 0 || speed > 300
      || (heading !== undefined && heading !== null
        && (!Number.isFinite(heading) || heading < 0 || heading >= 360))))) {
    return response.status(400).json({ error: 'The location update is invalid.' });
  }
  const user = store.users.find(item => item.id === request.user.id);
  if (!user) return response.status(404).json({ error: 'Driver account not found.' });
  if (isTracking && user.driverProfileComplete === false) {
    return response.status(403).json({ error: 'Complete your driver profile before sharing live location.' });
  }
  if (isTracking && user.status !== 'ACTIVE') {
    return response.status(403).json({ error: 'Your driver account must be approved before sharing a marketplace location.' });
  }
  user.isTracking = isTracking;
  user.locationUpdatedAt = isTracking ? new Date().toISOString() : null;
  if (isTracking) Object.assign(user, { lat, lng, speed, heading: heading ?? null });
  else {
    user.lat = null;
    user.lng = null;
    user.speed = 0;
    user.heading = null;
  }
  if (request.dispatchSchemaReady) {
    try {
      await databaseRequestClient.query(`
        INSERT INTO rider_dispatch_profiles
          (rider_id, is_active, is_available, vehicle_type, zone_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (rider_id)
        DO UPDATE SET is_active = EXCLUDED.is_active,
          is_available = EXCLUDED.is_available,
          vehicle_type = EXCLUDED.vehicle_type,
          zone_id = EXCLUDED.zone_id, updated_at = NOW()
      `, [
        user.id, user.status === 'ACTIVE', user.isAvailable === true,
        user.vehicleType || null, user.zone || null
      ]);
      if (isTracking) {
        await databaseRequestClient.query(`
          INSERT INTO rider_current_locations
            (rider_id, latitude, longitude, recorded_at, sharing_enabled)
          VALUES ($1, $2, $3, NOW(), TRUE)
          ON CONFLICT (rider_id)
          DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
            recorded_at = NOW(), sharing_enabled = TRUE
        `, [user.id, lat, lng]);
        const { rows: activeAssignments } = await databaseRequestClient.query(`
          SELECT delivery_id FROM delivery_assignments
          WHERE rider_id = $1 AND status = 'ACTIVE'
          ORDER BY assigned_at DESC LIMIT 1
        `, [user.id]);
        const activeDeliveryId = activeAssignments[0]?.delivery_id || null;
        if (activeDeliveryId || user.isAvailable === true) {
          await databaseRequestClient.query(`
            INSERT INTO rider_location_history (
              rider_id, delivery_id, latitude, longitude, context, recorded_at
            )
            VALUES ($1, $2, $3, $4, $5, NOW())
          `, [
            user.id,
            activeDeliveryId,
            lat,
            lng,
            activeDeliveryId ? 'ACTIVE_DELIVERY' : 'AVAILABLE_FOR_MATCHING'
          ]);
        }
      } else {
        await databaseRequestClient.query(`
          UPDATE rider_current_locations
          SET sharing_enabled = FALSE
          WHERE rider_id = $1
        `, [user.id]);
      }
    } catch (error) {
      console.error('Could not store structured rider location:', error);
      return response.status(503).json({ error: 'Rider location could not be updated right now.' });
    }
  }
  writeStore();
  const activeDelivery = store.stops.find(stop =>
    stop.assignedDriverId === user.id
    && ['RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION']
      .includes(stop.dispatchStatus)
  );
  const locationEvent = {
    id: user.id,
    name: user.name,
    vehicle: user.vehicle || '',
    zone: user.zone || '',
    lat: user.lat,
    lng: user.lng,
    speed: user.speed || 0,
    heading: Number.isFinite(user.heading) ? user.heading : null,
    isTracking: user.isTracking,
    isAvailable: user.isAvailable === true && !activeDelivery,
    assigned: Boolean(activeDelivery),
    deliveryId: activeDelivery?.id || null,
    dispatchStatus: activeDelivery?.dispatchStatus || null,
    locationUpdatedAt: user.locationUpdatedAt,
  };
  if (activeDelivery) {
    response.once('finish', () => {
      if (response.statusCode < 400) {
        notifyRealtimeRoom(`business:${activeDelivery.ownerAdminId}`, 'driver:location', {
          ...locationEvent,
          businessId: activeDelivery.ownerAdminId
        });
      }
    });
  }
  return response.json({ user: publicUser(user) });
});

app.patch('/api/users/:id/route-status', requireUser, async (request, response) => {
  const statuses = ['IDLE', 'PENDING', 'ACCEPTED', 'IN_PROGRESS'];
  const { routeStatus, routeStopCount } = request.body;
  if (!statuses.includes(routeStatus)) {
    return response.status(400).json({ error: 'The route status is invalid.' });
  }
  const driver = store.users.find(item => item.id === request.params.id && item.role === 'DRIVER');
  if (!driver) return response.status(404).json({ error: 'Driver not found.' });
  const isOwnerAdmin = request.user.role === 'ADMIN' && driver.ownerAdminId === request.user.id;
  const isDriverSelf = request.user.role === 'DRIVER' && driver.id === request.user.id;
  if (!isOwnerAdmin && !isDriverSelf) {
    return response.status(403).json({ error: 'You do not manage this driver account.' });
  }
  if ((isOwnerAdmin && !['IDLE', 'PENDING'].includes(routeStatus))
    || (isDriverSelf && !['IDLE', 'ACCEPTED', 'IN_PROGRESS'].includes(routeStatus))) {
    return response.status(403).json({ error: 'You cannot set this route status.' });
  }
  if (routeStatus === 'IDLE' && getActiveStoreDeliveriesForRider(driver.id).length > 0) {
    return response.status(409).json({
      error: 'Complete or cancel all active deliveries before setting the route to idle.'
    });
  }
  driver.routeStatus = routeStatus;
  driver.routeUpdatedAt = new Date().toISOString();
  if (isDriverSelf && routeStatus === 'IN_PROGRESS') {
    const startedAt = driver.routeUpdatedAt;
    for (const stop of store.stops.filter(item =>
      item.assignedDriverId === driver.id && item.dispatchStatus === 'RIDER_ACCEPTED'
    )) {
      stop.dispatchStatus = 'HEADING_TO_PICKUP';
      stop.dispatchStatusHistory = [
        ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
        { status: 'HEADING_TO_PICKUP', at: startedAt, riderId: driver.id }
      ];
    }
  }
  if (Number.isInteger(routeStopCount) && routeStopCount >= 0 && routeStopCount <= 500) {
    driver.routeStopCount = routeStopCount;
  }
  if (request.dispatchSchemaReady) {
    try {
      for (const stop of store.stops.filter(item => item.assignedDriverId === driver.id)) {
        await syncDispatchDelivery(databaseRequestClient, stop);
      }
      await databaseRequestClient.query(`
        UPDATE rider_dispatch_profiles
        SET is_available = $2, updated_at = NOW()
        WHERE rider_id = $1
      `, [driver.id, driver.isAvailable === true]);
    } catch (error) {
      console.error('Could not synchronize rider route status:', error);
      return response.status(503).json({ error: 'The rider route status could not be updated right now.' });
    }
  }
  writeStore();
  return response.json({
    user: publicUserForViewer(driver, request.user),
    stops: store.stops.filter(stop => stop.assignedDriverId === driver.id)
  });
});

app.patch('/api/stops/:id/pickup', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only the assigned rider can confirm package pickup.' });
  }
  const stop = store.stops.find(item =>
    item.id === request.params.id
    && item.assignedDriverId === request.user.id
  );
  if (!stop) return response.status(404).json({ error: 'This delivery is not assigned to you.' });
  if (stop.dispatchStatus !== 'HEADING_TO_PICKUP') {
    return response.status(409).json({ error: 'Start the delivery journey before confirming package pickup.' });
  }
  const pickedUpAt = new Date().toISOString();
  stop.status = 'IN_PROGRESS';
  stop.dispatchStatus = 'HEADING_TO_DESTINATION';
  stop.pickedUpAt = pickedUpAt;
  stop.dispatchStatusHistory = [
    ...(Array.isArray(stop.dispatchStatusHistory) ? stop.dispatchStatusHistory : []),
    { status: 'HEADING_TO_DESTINATION', at: pickedUpAt, riderId: request.user.id }
  ];
  if (request.dispatchSchemaReady) {
    try {
      await syncDispatchDelivery(databaseRequestClient, stop);
      await databaseRequestClient.query(`
        INSERT INTO delivery_status_history (delivery_id, status, actor_id)
        VALUES ($1, 'HEADING_TO_DESTINATION', $2)
      `, [stop.id, request.user.id]);
    } catch (error) {
      console.error('Could not record package pickup in dispatch storage:', error);
      return response.status(503).json({ error: 'Package pickup could not be recorded right now.' });
    }
  }
  writeStore();
  return response.json({ stop });
});

app.post(
  '/api/stops/:id/verification-code',
  requireUser,
  requireAdmin,
  rateLimit({ windowMs: 60 * 60 * 1000, limit: 20 }),
  async (request, response) => {
    if (!request.dispatchSchemaReady || !request.deliveryVerificationReady
      || !request.deliveryCodeEncryptionReady) {
      return response.status(503).json({ error: 'Delivery verification is unavailable until database migrations are applied.' });
    }
    const stop = store.stops.find(item =>
      item.id === request.params.id && item.ownerAdminId === request.user.id
    );
    if (!stop) return response.status(404).json({ error: 'Delivery not found in your business.' });
    if (!stop.deliveryVerificationRequired) {
      return response.status(409).json({ error: 'This delivery does not require a verification code.' });
    }
    if (['DELIVERED', 'FAILED', 'CANCELLED'].includes(dispatchStatusFromStop(stop))) {
      return response.status(409).json({ error: 'A verification code cannot be issued for a completed or cancelled delivery.' });
    }
    const phone = normalizeRecipientPhone(stop.receiverPhone);
    if (!phone) {
      return response.status(400).json({ error: 'Enter a valid recipient phone number before generating a code.' });
    }
    const client = databaseRequestClient;
    if (!client) return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });

    try {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [stop.id]
      );
      const secret = deliveryVerificationSecret();
      const phoneHash = hashRecipientPhone(phone, secret);
      const { rows } = await client.query(`
        SELECT code_hash, recipient_phone_hash, expires_at, sent_at,
          failed_attempts, send_count, last_sent_at, verified_at, created_at
        FROM delivery_verification_codes
        WHERE delivery_id = $1
        FOR UPDATE
      `, [stop.id]);
      const existing = rows[0];
      if (existing?.verified_at) {
        return response.status(409).json({ error: 'This delivery code has already been used.' });
      }
      const issueState = getDeliveryCodeIssueState(existing);
      if (issueState.cooldown) {
        return response.status(429).json({ error: 'Wait one minute before generating another delivery code.' });
      }
      if (issueState.limitReached) {
        return response.status(429).json({ error: 'This delivery code has reached its generation limit. Try again later.' });
      }

      const code = generateDeliveryCode();
      const codeHash = hashDeliveryCode(stop.id, code, secret);
      const encryptedCode = encryptDeliveryCode(stop.id, code, secret);
      const sendCount = issueState.nextSendCount;
      try {
        await persistDeliveryCode({
          client,
          deliveryId: stop.id,
          codeHash,
          phoneHash,
          sendCount,
          ...encryptedCode
        });
      } catch (error) {
        console.error('Could not persist delivery verification code:', error);
        return response.status(503).json({ error: 'The delivery code could not be generated right now.' });
      }

      try {
        await markDeliveryCodeSent(client, stop.id, codeHash);
      } catch (error) {
        console.error(`Could not activate the delivery verification code for ${stop.id}:`, error.message);
        return response.status(503).json({
          error: 'The delivery code could not be activated right now.'
        });
      }

      stop.deliveryVerificationCodeLength = 4;
      writeStore();
      return response.status(201).json({ issued: true, code, smsSent: false });
    } catch (error) {
      console.error('Could not issue delivery verification code:', error);
      return response.status(503).json({ error: 'The delivery code could not be issued right now.' });
    }
  }
);

app.get(
  '/api/stops/:id/verification-code',
  requireUser,
  requireAdmin,
  rateLimit({ windowMs: 60 * 60 * 1000, limit: 30 }),
  async (request, response) => {
    if (!request.deliveryVerificationReady || !request.deliveryCodeEncryptionReady) {
      return response.status(503).json({ error: 'Delivery code retrieval is unavailable until database migrations are applied.' });
    }
    if (!databaseRequestClient) {
      return response.status(503).json({ error: 'Delivery code retrieval is temporarily unavailable.' });
    }
    const stop = store.stops.find(item =>
      item.id === request.params.id
      && item.ownerAdminId === request.user.id
      && item.assignedDriverId
    );
    if (!stop) return response.status(404).json({ error: 'Assigned delivery not found in your business.' });
    if (!stop.deliveryVerificationRequired) {
      return response.status(409).json({ error: 'This delivery does not require a verification code.' });
    }
    if (['DELIVERED', 'FAILED', 'CANCELLED'].includes(dispatchStatusFromStop(stop))) {
      return response.status(409).json({ error: 'The recipient code is no longer available for a completed or cancelled delivery.' });
    }
    const phone = normalizeRecipientPhone(stop.receiverPhone);
    if (!phone) {
      return response.status(409).json({ error: 'A valid recipient phone number is required to retrieve this code.' });
    }

    try {
      const secret = deliveryVerificationSecret();
      const { rows } = await databaseRequestClient.query(`
        SELECT code_hash, recipient_phone_hash, expires_at, failed_attempts,
          verified_at, code_ciphertext, code_iv, code_auth_tag
        FROM delivery_verification_codes
        WHERE delivery_id = $1
          AND sent_at IS NOT NULL
          AND expires_at > NOW()
          AND verified_at IS NULL
          AND failed_attempts < 5
        LIMIT 1
      `, [stop.id]);
      const verification = rows[0];
      if (!verification
        || verification.recipient_phone_hash !== hashRecipientPhone(phone, secret)) {
        return response.status(404).json({ error: 'No current recipient verification code is available for this delivery.' });
      }
      if (!verification.code_ciphertext || !verification.code_iv || !verification.code_auth_tag) {
        return response.status(409).json({ error: 'This code was generated before secure code display was enabled. Generate a new code for this delivery.' });
      }
      const code = decryptDeliveryCode(stop.id, verification, secret);
      const codeLength = getDeliveryCodeLength(stop);
      if (!new RegExp(`^\\d{${codeLength}}$`).test(code)
        || !verifyDeliveryCode(stop.id, code, verification.code_hash, secret, codeLength)) {
        throw new Error('Stored delivery verification code failed its integrity check.');
      }
      return response.json({ issued: true, code });
    } catch (error) {
      console.error('Could not retrieve recipient delivery code:', error);
      return response.status(503).json({ error: 'The recipient code could not be retrieved right now.' });
    }
  }
);

app.post('/api/stops/:id/proof', requireUser, async (request, response) => {
  if (request.user.role !== 'DRIVER') {
    return response.status(403).json({ error: 'Only the assigned rider can submit delivery proof.' });
  }
  if (!request.dispatchSchemaReady) {
    return response.status(503).json({ error: 'Structured proof records are unavailable until dispatch migrations are applied.' });
  }
  const stop = store.stops.find(item =>
    item.id === request.params.id && item.assignedDriverId === request.user.id
  );
  if (!stop) return response.status(404).json({ error: 'This delivery is not assigned to you.' });
  if (stop.dispatchStatus !== 'HEADING_TO_DESTINATION') {
    return response.status(409).json({ error: 'Confirm package pickup before submitting delivery proof.' });
  }
  if (stop.deliveryVerificationRequired && !request.deliveryVerificationReady) {
    return response.status(503).json({ error: 'Delivery verification is temporarily unavailable.' });
  }
  const deliveryCodeLength = getDeliveryCodeLength(stop);
  const deliveryCode = cleanText(request.body.deliveryCode, deliveryCodeLength);
  if (stop.deliveryVerificationRequired
    && !new RegExp(`^\\d{${deliveryCodeLength}}$`).test(deliveryCode)) {
    return response.status(400).json({
      error: `Enter the ${deliveryCodeLength}-digit recipient delivery code.`
    });
  }
  const customerName = cleanText(request.body.customerName, 120);
  const driverNotes = cleanText(request.body.driverNotes, 1000);
  const signature = request.body.customerSignature;
  const photo = request.body.customerPhoto || '';
  if (!customerName
    || typeof signature !== 'string'
    || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature)
    || signature.length > 1_500_000
    || (photo && (typeof photo !== 'string'
      || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)
      || photo.length > 5_000_000))) {
    return response.status(400).json({ error: 'Provide a recipient name, valid signature, and an optional supported image under 5 MB.' });
  }
  const proofTime = new Date().toISOString();
  const completedStop = {
    ...stop,
    status: 'DELIVERED',
    dispatchStatus: 'DELIVERED',
    customerName,
    driverNotes,
    customerSignature: signature,
    customerPhoto: photo,
    deliveredAt: proofTime
  };
  let routeSequenceWarning = '';
  let googleDriveProof = null;
  try {
    await databaseRequestClient.query('SAVEPOINT dispatch_delivery_proof');
    let deliveryCodeVerified = false;
    if (stop.deliveryVerificationRequired) {
      const { rows: codeRows } = await databaseRequestClient.query(`
        SELECT code_hash, recipient_phone_hash, expires_at, sent_at,
          failed_attempts, verified_at
        FROM delivery_verification_codes
        WHERE delivery_id = $1
        FOR UPDATE
      `, [stop.id]);
      const verification = codeRows[0];
      const phone = normalizeRecipientPhone(stop.receiverPhone);
      if (!verification?.sent_at
        || verification.verified_at
        || new Date(verification.expires_at).getTime() <= Date.now()
        || !phone
        || verification.recipient_phone_hash !== hashRecipientPhone(phone, deliveryVerificationSecret())) {
        await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_delivery_proof');
        return response.status(409).json({ error: 'A current recipient delivery code must be generated before delivery can be confirmed.' });
      }
      if (Number(verification.failed_attempts) >= 5) {
        await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_delivery_proof');
        return response.status(429).json({ error: 'Too many incorrect code attempts. Ask the business to generate a new delivery code.' });
      }
      if (!verifyDeliveryCode(
        stop.id,
        deliveryCode,
        verification.code_hash,
        deliveryVerificationSecret(),
        deliveryCodeLength
      )) {
        await databaseRequestClient.query(`
          UPDATE delivery_verification_codes
          SET failed_attempts = failed_attempts + 1
          WHERE delivery_id = $1 AND failed_attempts < 5
        `, [stop.id]);
        return response.status(400).json({ error: 'The recipient delivery code is incorrect.' });
      }
      await databaseRequestClient.query(`
        UPDATE delivery_verification_codes
        SET verified_at = NOW()
        WHERE delivery_id = $1 AND verified_at IS NULL
      `, [stop.id]);
      deliveryCodeVerified = true;
    }
    const { rows: assignmentRows } = await databaseRequestClient.query(`
      SELECT assignment_id
      FROM delivery_assignments
      WHERE delivery_id = $1 AND rider_id = $2 AND status = 'ACTIVE'
      FOR UPDATE
    `, [stop.id, request.user.id]);
    if (!assignmentRows.length) {
      await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_delivery_proof');
      return response.status(409).json({ error: 'This delivery no longer has an active assignment.' });
    }
    googleDriveProof = await uploadDeliveryProofToGoogleDrive({
      deliveryId: stop.id,
      deliveryName: stop.name,
      customerName,
      driverNotes,
      customerSignature: signature,
      customerPhoto: photo,
      deliveredAt: proofTime,
      riderId: request.user.id,
      deliveryCodeVerified
    });
    if (googleDriveProof.status === 'uploaded') {
      completedStop.googleDriveProof = {
        folderId: googleDriveProof.folderId,
        folderName: googleDriveProof.folderName,
        manifestFileId: googleDriveProof.manifestFileId,
        manifestUrl: googleDriveProof.manifestUrl
      };
    }
    await databaseRequestClient.query(`
      INSERT INTO delivery_proofs
        (proof_id, delivery_id, assignment_id, rider_id, proof_type, details, captured_at)
      VALUES ($1, $2, $3, $4, 'SIGNATURE', $5::jsonb, $6)
    `, [
      crypto.randomUUID(),
      stop.id,
      assignmentRows[0].assignment_id,
      request.user.id,
      JSON.stringify({
        customerName,
        driverNotes,
        customerSignature: signature,
        customerPhoto: photo || null,
        googleDriveProof: googleDriveProof.status === 'uploaded'
          ? completedStop.googleDriveProof
          : null
      }),
      proofTime
    ]);
    store.stops = store.stops.map(item => item.id === stop.id ? completedStop : item);
    await syncDispatchDelivery(databaseRequestClient, completedStop);
    const driver = store.users.find(user => user.id === request.user.id && user.role === 'DRIVER');
    let remainingActiveStops = [];
    if (driver) {
      const activeStatuses = new Set([
        'RIDER_ASSIGNED', 'RIDER_ACCEPTED', 'HEADING_TO_PICKUP',
        'ARRIVED_AT_PICKUP', 'HEADING_TO_DESTINATION'
      ]);
      remainingActiveStops = store.stops.filter(item =>
        item.assignedDriverId === driver.id && activeStatuses.has(dispatchStatusFromStop(item))
      );
      driver.routeStatus = remainingActiveStops.length ? 'IN_PROGRESS' : 'IDLE';
      driver.routeStopCount = remainingActiveStops.length;
      driver.routeUpdatedAt = proofTime;
    }
    if (driver && remainingActiveStops.length > 0) {
      try {
        await updateDriverRouteSequence(driver.id, request, { preserveSequence: true });
      } catch (error) {
        routeSequenceWarning = error.message;
        console.warn('Delivery completed, but the remaining route could not be recalculated:', error.message);
        markRouteSequenceUnavailable(driver.id, routeSequenceWarning);
      }
    }
    await databaseRequestClient.query('RELEASE SAVEPOINT dispatch_delivery_proof');
  } catch (error) {
    try {
      await databaseRequestClient.query('ROLLBACK TO SAVEPOINT dispatch_delivery_proof');
    } catch (rollbackError) {
      console.error('Could not roll back delivery proof submission:', rollbackError);
    }
    console.error('Could not save independent delivery proof:', error);
    return response.status(503).json({ error: 'Delivery proof could not be saved right now.' });
  }
  writeStore();
  const completedDriver = store.users.find(user => user.id === request.user.id && user.role === 'DRIVER');
  emitRouteUpdated(request.user.id, [completedStop], proofTime);
  return response.status(201).json({
    stop: completedStop,
    user: completedDriver ? publicUser(completedDriver) : null,
    ...(routeSequenceWarning ? { routeSequenceWarning } : {}),
    ...(googleDriveProof?.status === 'not_configured'
      ? { googleDriveWarning: 'Delivery proof was saved locally, but Google Drive upload is not configured.' }
      : {})
  });
});

app.delete('/api/users/:id', requireUser, requireAdmin, async (request, response) => {
  const driver = store.users.find(user =>
    user.id === request.params.id &&
    user.role === 'DRIVER' &&
    user.ownerAdminId === request.user.id
  );
  if (!driver) return response.status(404).json({ error: 'Driver not found in your fleet.' });
  const activeAcceptedDeliveries = store.stops.filter(stop =>
    stop.assignedDriverId === driver.id
    && ['RIDER_ACCEPTED', 'HEADING_TO_PICKUP', 'HEADING_TO_DESTINATION'].includes(stop.dispatchStatus)
  );
  if (activeAcceptedDeliveries.length > 0) {
    return response.status(409).json({ error: 'This rider cannot be removed while an accepted delivery is active.' });
  }
  if (request.dispatchSchemaReady) {
    try {
      await databaseRequestClient.query(`
        UPDATE rider_dispatch_profiles
        SET is_active = FALSE, is_available = FALSE, updated_at = NOW()
        WHERE rider_id = $1
      `, [driver.id]);
      await databaseRequestClient.query(`
        UPDATE dispatch_business_riders
        SET active = FALSE
        WHERE rider_id = $1
      `, [driver.id]);
      await databaseRequestClient.query(`
        UPDATE rider_current_locations
        SET sharing_enabled = FALSE
        WHERE rider_id = $1
      `, [driver.id]);
      await databaseRequestClient.query(`
        UPDATE dispatch_offers
        SET status = 'CANCELLED', responded_at = NOW()
        WHERE rider_id = $1 AND status = 'PENDING'
      `, [driver.id]);
    } catch (error) {
      console.error('Could not deactivate the deleted rider in dispatch storage:', error);
      return response.status(503).json({ error: 'The rider could not be removed right now.' });
    }
  }
  store.deliveryOffers = store.deliveryOffers.map(offer => {
    if (offer.status !== 'OPEN' || !offer.riderIds.includes(driver.id)) return offer;
    const remainingRiderIds = offer.riderIds.filter(riderId => riderId !== driver.id);
    return {
      ...offer,
      riderIds: remainingRiderIds,
      rejectedByIds: offer.rejectedByIds.filter(riderId => riderId !== driver.id),
      ...(remainingRiderIds.length === 0 ? { status: 'CLOSED' } : {})
    };
  });
  store.users = store.users.filter(user => user.id !== driver.id);
  writeStore();
  return response.json({ ok: true });
});

app.get('/api/invitations', requireUser, requireAdmin, (request, response) => {
  const invitations = store.invitations
    .filter(invite => invite.ownerAdminId === request.user.id)
    .map(invite => {
      const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5173/Tobs-circuit/';
      const url = new URL(baseUrl);
      url.search = '';
      url.hash = '';
      url.searchParams.set('invite', invite.token);
      return { ...invite, applicationUrl: url.toString() };
    });
  return response.json({ invitations });
});

app.post('/api/invitations', requireUser, requireAdmin, rateLimit({ limit: 10 }), async (request, response) => {
  const email = cleanText(request.body.email, 254).toLowerCase();
  if (email && !validEmail(email)) return response.status(400).json({ error: 'Enter a valid driver email address or leave it blank.' });
  if (email && store.users.some(user => user.email === email)) {
    return response.status(409).json({ error: 'An account already exists for this email.' });
  }
  if (!process.env.APP_BASE_URL && isProduction) {
    return response.status(503).json({ error: 'Set APP_BASE_URL on the server before sending invitations.' });
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5173/Tobs-circuit/';
  let applicationUrl;
  try {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid application URL protocol.');
    url.search = '';
    url.hash = '';
    url.searchParams.set('invite', token);
    applicationUrl = url.toString();
  } catch (error) {
    console.error('Invalid APP_BASE_URL setting:', error);
    return response.status(503).json({ error: 'The application URL is not configured correctly on the server.' });
  }

  const invite = {
    id: crypto.randomUUID(),
    token,
    email,
    orgName: request.user.orgName,
    ownerAdminId: request.user.id,
    createdAt: new Date().toISOString(),
    status: 'PENDING'
  };
  let sent = false;
  let emailWarning = '';
  if (email) {
    if (!termiiEmailConfigured(process.env.TERMII_INVITATION_EMAIL_TEMPLATE_ID)) {
      emailWarning = 'Termii invitation email is not configured. Add the Termii email configuration and invitation template; you can copy and share the application link meanwhile.';
    } else {
      try {
        await sendTermiiInvitationEmail({
          email,
          organization: request.user.orgName,
          applicationUrl
        });
        sent = true;
      } catch (error) {
        logTermiiDeliveryFailure('Driver invitation email could not be sent through Termii:', error);
        emailWarning = 'Termii could not send the invitation email. Check the Termii email configuration and invitation template; copy and share the application link as a backup.';
      }
    }
  }
  store.invitations = store.invitations.filter(item =>
    !(email && item.ownerAdminId === request.user.id && item.email === email && item.status === 'PENDING')
  );
  store.invitations.unshift(invite);
  writeStore();
  return response.status(201).json({ invite: { ...invite, applicationUrl }, sent, emailWarning });
});

app.use('/api', (request, response) => response.status(404).json({ error: 'API route not found.' }));
const distributionDirectory = path.join(__dirname, 'dist');
app.use(express.static(distributionDirectory));
app.use('/Tobs-circuit', express.static(distributionDirectory));
app.use((request, response, next) => {
  if (request.method !== 'GET' || request.path.startsWith('/api/')) return next();
  return response.sendFile(path.join(distributionDirectory, 'index.html'));
});

export default app;
export { httpServer };

if (!process.env.VERCEL) {
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`DropLag server listening on port ${httpServer.address().port}.`);
  });
}
