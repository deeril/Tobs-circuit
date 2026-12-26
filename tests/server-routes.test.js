import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  businessDriverConversationId,
  resolveBusinessDriverConversation
} from '../server/business-driver-conversations.js';
import { getHistoricalRiderLinkError } from '../server/historical-rider-link.js';
import { readFileSync } from 'node:fs';

process.env.VERCEL ||= '1';
const {
  default: app,
  getSessionLifetimeMs,
  signPricingQuote,
  validateDriverApplication,
  verifyPricingQuote
} = await import('../server.js');

describe('server route registration', () => {
  it('falls back to public STUN when temporary TURN credentials fail', () => {
    const serverSource = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(serverSource, /Temporary TURN credentials are unavailable; using public STUN fallback/);
    assert.match(serverSource, /stun:stun\.l\.google\.com:19302/);
  });

  it('does not include outbound SMS sends in server flows', () => {
    const serverSource = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
    assert.doesNotMatch(serverSource, /sendTermiiSms|sendDeliveryStatusUpdates|smsSent:\s*true/);
  });

  it('registers the super admin driver verification endpoint', () => {
    const routes = [];
    const stack = app.router?.stack || [];
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          routes.push(`${method.toUpperCase()} ${layer.route.path}`);
        }
      }
    }

    assert.ok(routes.includes('POST /api/super-admin/drivers/:id/verification'));
    assert.ok(routes.includes('POST /api/stops/route-sequence/:driverId'));
    assert.ok(routes.includes('POST /api/stops/:id/verification-code'));
    assert.ok(routes.includes('GET /api/stops/:id/verification-code'));
    assert.ok(routes.includes('POST /api/stops/:id/proof'));
    assert.ok(routes.includes('POST /api/stops/:id/history-rider'));
    assert.ok(routes.includes('POST /api/auth/register-driver'));
    assert.ok(routes.includes('POST /api/auth/register-passenger'));
    assert.ok(routes.includes('POST /api/auth/google'));
    assert.ok(routes.includes('GET /api/ride-pricing/rules'));
    assert.ok(routes.includes('PUT /api/ride-pricing/rules'));
    assert.ok(routes.includes('POST /api/passenger-trips/estimate'));
    assert.ok(routes.includes('GET /api/passenger-trips'));
    assert.ok(routes.includes('POST /api/passenger-trips'));
    assert.ok(routes.includes('POST /api/passenger-trips/:id/cancel'));
    assert.ok(routes.includes('GET /api/users/me/driver-application'));
    assert.ok(routes.includes('PUT /api/users/me/driver-application'));
    assert.ok(routes.includes('GET /api/users/me/payout'));
    assert.ok(routes.includes('PUT /api/users/me/payout'));
    assert.ok(routes.includes('GET /api/marketplace/drivers'));
    assert.ok(routes.includes('GET /api/admin/drivers/:id/messages'));
    assert.ok(routes.includes('POST /api/admin/drivers/:id/messages'));
    assert.ok(routes.includes('GET /api/driver/business-admin/messages'));
    assert.ok(routes.includes('POST /api/driver/business-admin/messages'));
    assert.ok(routes.includes('DELETE /api/dispatch/notifications'));
    assert.ok(routes.includes('DELETE /api/dispatch/notifications/:id'));
  });

  it('does not clear dispatch notifications when the dispatch schema is unavailable', async () => {
    for (const path of ['/api/dispatch/notifications', '/api/dispatch/notifications/:id']) {
      const route = (app.router?.stack || []).find(layer =>
        layer.route?.path === path && layer.route.methods.delete
      )?.route;
      assert.ok(route, `DELETE ${path} should be registered`);
      const handler = route.stack[route.stack.length - 1].handle;
      let statusCode = 200;
      let result;

      await handler(
        {
          dispatchSchemaReady: false,
          params: { id: 'notification-to-clear' },
          user: { id: 'notification-recipient' }
        },
        {
          status(code) {
            statusCode = code;
            return this;
          },
          json(value) {
            result = value;
            return this;
          }
        }
      );

      assert.equal(statusCode, 503);
      assert.match(result.error, /notifications are unavailable/i);
    }
  });

  it('rejects unsupported business pickup radii', async () => {
    const route = (app.router?.stack || []).find(layer =>
      layer.route?.path === '/api/dispatch/business-preferences'
        && layer.route.methods.patch
    )?.route;
    assert.ok(route);
    const handler = route.stack[route.stack.length - 1].handle;
    let statusCode = 200;
    let result;

    await handler(
      {
        body: { pickupRadiusKm: 4 },
        dispatchSchemaReady: false,
        user: { id: 'business', role: 'ADMIN' }
      },
      {
        status(code) {
          statusCode = code;
          return this;
        },
        json(value) {
          result = value;
          return this;
        }
      }
    );

    assert.equal(statusCode, 400);
    assert.match(result.error, /pickup radius must be 3, 5, 7, or 10 kilometres/i);
  });

  it('accepts driver onboarding without a typed signature but requires both agreements', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const application = {
      fullName: 'Test Rider',
      identityType: 'NIN',
      identityNumber: '12345678901',
      motherName: 'Mother Name',
      fatherName: 'Father Name',
      phone: '+2348012345678',
      nextOfKinName: 'Next Of Kin',
      nextOfKinPhone: '+2348098765432',
      nextOfKinIdentityType: 'NIN',
      nextOfKinIdentityNumber: '10987654321',
      residentialAddress: 'Lagos, Nigeria',
      zone: 'Lagos',
      vehicleType: 'BICYCLE',
      nextOfKinConsent: true,
      dataNoticeAccepted: true,
      termsAccepted: true,
      termsVersion: 'tobs-driver-rider-terms-2026-11-16-v1',
      dataNoticeVersion: 'tobs-driver-data-notice-2026-12-20-v2',
      driverPhoto: png,
      nextOfKinPhoto: png
    };

    assert.equal(validateDriverApplication(application, 'BICYCLE'), '');
    assert.match(
      validateDriverApplication({ ...application, termsAccepted: false }, 'BICYCLE'),
      /agree to both current onboarding documents/
    );
  });

  it('identifies the specific missing driver onboarding details', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const application = {
      fullName: 'Test Rider',
      identityType: 'NIN',
      identityNumber: '',
      motherName: 'Mother Name',
      fatherName: 'Father Name',
      phone: '+2348012345678',
      nextOfKinName: 'Next Of Kin',
      nextOfKinPhone: '+2348098765432',
      nextOfKinIdentityType: 'NIN',
      nextOfKinIdentityNumber: '10987654321',
      residentialAddress: 'Lagos, Nigeria',
      zone: 'Lagos',
      nextOfKinConsent: true,
      dataNoticeAccepted: true,
      termsAccepted: true,
      termsVersion: 'tobs-driver-rider-terms-2026-11-16-v1',
      dataNoticeVersion: 'tobs-driver-data-notice-2026-12-20-v2',
      driverPhoto: png,
      nextOfKinPhoto: ''
    };

    const error = validateDriverApplication(application, 'BICYCLE');

    assert.match(error, /valid NIN \(11 digits\) or passport number/);
    assert.match(error, /valid next-of-kin photo/);
  });

  it('links completed deliveries to a rider in the owning business and rejects active assignments', () => {
    const adminId = 'history-admin';
    const rider = { id: 'history-rider', role: 'DRIVER', ownerAdminId: adminId };
    const stop = {
      id: 'history-delivery',
      ownerAdminId: adminId,
      assignedDriverId: '',
      dispatchStatus: 'DELIVERED'
    };

    assert.equal(getHistoricalRiderLinkError(stop, rider, adminId), null);
    assert.equal(
      getHistoricalRiderLinkError({ ...stop, assignedDriverId: 'stale-rider' }, rider, adminId),
      null
    );
    assert.equal(getHistoricalRiderLinkError(stop, rider, adminId, true)?.status, 409);
    assert.equal(
      getHistoricalRiderLinkError({ ...stop, dispatchStatus: 'UNASSIGNED' }, rider, adminId)?.status,
      409
    );
    assert.equal(
      getHistoricalRiderLinkError(stop, { ...rider, ownerAdminId: 'other-business' }, adminId)?.status,
      400
    );
    assert.equal(
      getHistoricalRiderLinkError(stop, rider, 'other-business')?.status,
      404
    );
  });

  it('accepts the wrapped and legacy array payloads for route stops', async () => {
    const route = (app.router?.stack || []).find(layer =>
      layer.route?.path === '/api/stops' && layer.route.methods.put
    )?.route;
    assert.ok(route, 'PUT /api/stops should be registered');
    const handler = route.stack[route.stack.length - 1].handle;
    const stop = {
      id: 'payload-contract-stop',
      name: 'Recipient',
      address: 'Destination',
      status: 'PENDING',
      receiverPhone: '+2348012345678'
    };

    for (const body of [{ stops: [stop] }, [stop]]) {
      let statusCode = 200;
      let result;
      await handler(
        {
          body,
          user: { id: 'payload-contract-admin', role: 'ADMIN' },
          deliveryVerificationReady: false
        },
        {
          status(code) {
            statusCode = code;
            return this;
          },
          json(value) {
            result = value;
            return this;
          }
        }
      );
      assert.equal(statusCode, 503);
      assert.match(result.error, /verification is unavailable/);
    }
  });

  it('rejects invalid optional receiver email addresses on new deliveries', async () => {
    const route = (app.router?.stack || []).find(layer =>
      layer.route?.path === '/api/stops' && layer.route.methods.put
    )?.route;
    assert.ok(route, 'PUT /api/stops should be registered');
    const handler = route.stack[route.stack.length - 1].handle;
    let statusCode = 200;
    let result;

    await handler(
      {
        body: {
          stops: [{
            id: 'invalid-receiver-email-stop',
            name: 'Recipient',
            address: 'Destination',
            status: 'PENDING',
            receiverPhone: '+2348012345678',
            receiverEmail: 'not-an-email'
          }]
        },
        user: { id: 'receiver-email-admin', role: 'ADMIN' },
        deliveryVerificationReady: true
      },
      {
        status(code) {
          statusCode = code;
          return this;
        },
        json(value) {
          result = value;
          return this;
        }
      }
    );

    assert.equal(statusCode, 400);
    assert.match(result.error, /valid receiver email address/);
  });

  it('limits direct rider conversations to the active business owner and rider', () => {
    const admin = { id: 'f89d68dd-21da-43a8-88fc-1b9dd437ce7f', role: 'ADMIN', status: 'ACTIVE' };
    const driver = {
      id: 'd2bebf7f-c34e-42b9-9b5b-65bc914c5f13',
      role: 'DRIVER',
      status: 'ACTIVE',
      ownerAdminId: admin.id
    };
    const otherAdmin = { id: '47b55bc2-d604-4c28-ad14-150f41d7ed9f', role: 'ADMIN', status: 'ACTIVE' };
    const conversationId = businessDriverConversationId(admin.id, driver.id);

    assert.equal(
      resolveBusinessDriverConversation(conversationId, admin, [admin, driver, otherAdmin]).recipientId,
      driver.id
    );
    assert.equal(
      resolveBusinessDriverConversation(conversationId, driver, [admin, driver, otherAdmin]).recipientId,
      admin.id
    );
    assert.equal(resolveBusinessDriverConversation(conversationId, otherAdmin, [admin, driver, otherAdmin]), null);
    assert.equal(
      resolveBusinessDriverConversation(conversationId, admin, [admin, { ...driver, status: 'SUSPENDED' }]),
      null
    );
    assert.equal(
      resolveBusinessDriverConversation(conversationId, admin, [admin, { ...driver, ownerAdminId: otherAdmin.id }]),
      null
    );
    assert.equal(businessDriverConversationId('not-an-id', driver.id), null);
  });

  it('does not attach signed-in middleware to address lookups', () => {
    const stack = app.router?.stack || [];
    for (const path of ['/api/geocode/search', '/api/geocode/reverse']) {
      const route = stack.find(layer => layer.route?.path === path)?.route;
      assert.ok(route, `${path} should be registered`);
      assert.ok(!route.stack.some(layer => layer.handle.name === 'requireUser'));
    }
  });

  it('keeps remembered sign-ins active longer than regular sessions', () => {
    assert.equal(getSessionLifetimeMs(false), 12 * 60 * 60 * 1000);
    assert.equal(getSessionLifetimeMs(true), 30 * 24 * 60 * 60 * 1000);
  });

  it('accepts valid pricing quotes and rejects tampered ones', () => {
    const businessId = 'admin-123';
    const quote = signPricingQuote({
      businessId,
      pickup: { lat: 6.5, lng: 3.3 },
      destination: { lat: 6.7, lng: 3.5 },
      distanceKm: 12.4,
      durationMinutes: 24,
      price: 2450,
      currency: 'NGN',
      ruleVersion: 2,
      expiresAt: Date.now() + 60_000
    });

    const verified = verifyPricingQuote(quote, businessId);
    assert.ok(verified);
    assert.equal(verified.businessId, businessId);
    assert.equal(verified.currency, 'NGN');
    assert.equal(verified.ruleVersion, 2);
    assert.equal(verified.price, 2450);
    const [payload, signature] = quote.split('.');
    const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    assert.equal(verifyPricingQuote(`${payload}.${tamperedSignature}`, businessId), null);
  });
});
