import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  googleDriveConfiguration,
  uploadDeliveryProofToGoogleDrive
} from '../server/google-drive.js';

describe('Google Drive delivery proof storage', () => {
  it('leaves Drive storage optional when credentials are not configured', async () => {
    assert.equal(googleDriveConfiguration({}), null);
    assert.deepEqual(
      await uploadDeliveryProofToGoogleDrive({
        env: {},
        deliveryId: 'delivery-1',
        deliveryName: 'Package 1'
      }),
      { status: 'not_configured' }
    );
  });

  it('requires both the service-account credentials and parent folder', () => {
    assert.throws(
      () => googleDriveConfiguration({ GOOGLE_DRIVE_FOLDER_ID: 'folder-1' }),
      /GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON/
    );
    assert.throws(
      () => googleDriveConfiguration({ GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: '{}' }),
      /GOOGLE_DRIVE_FOLDER_ID/
    );
  });

  it('rejects malformed service-account JSON', () => {
    assert.throws(
      () => googleDriveConfiguration({
        GOOGLE_DRIVE_FOLDER_ID: 'folder-1',
        GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: 'not-json'
      }),
      /JSON is invalid/
    );
  });

  it('requires service-account email and private key', () => {
    assert.throws(
      () => googleDriveConfiguration({
        GOOGLE_DRIVE_FOLDER_ID: 'folder-1',
        GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: '{"client_email":"drive@test.invalid"}'
      }),
      /credentials are incomplete/
    );
  });
});
