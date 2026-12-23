import crypto from 'node:crypto';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_URL = 'https://www.googleapis.com';

export function googleDriveConfiguration(env = process.env) {
  const serviceAccountJson = String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim();
  const parentFolderId = String(env.GOOGLE_DRIVE_FOLDER_ID || '').trim();
  if (!serviceAccountJson && !parentFolderId) return null;
  if (!serviceAccountJson || !parentFolderId) {
    throw new Error('Google Drive requires GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON and GOOGLE_DRIVE_FOLDER_ID.');
  }
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(serviceAccountJson);
  } catch {
    throw new Error('Google Drive service-account JSON is invalid.');
  }
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('Google Drive service-account credentials are incomplete.');
  }
  return { serviceAccount, parentFolderId };
}

async function googleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const claim = encode({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/drive.file',
    aud: GOOGLE_TOKEN_URL,
    iat: now,
    exp: now + 3600
  });
  const unsigned = `${header}.${claim}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), {
    key: serviceAccount.private_key,
    padding: crypto.constants.RSA_PKCS1_PADDING
  }).toString('base64url');
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`
    })
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error(result.error_description || result.error || 'Google Drive authentication failed.');
  }
  return result.access_token;
}

async function googleJson(url, accessToken, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {})
    }
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error?.message || `Google Drive request failed with status ${response.status}.`);
  }
  return result;
}

async function findOrCreateFolder(accessToken, parentFolderId, folderName) {
  const query = [
    `name='${folderName.replaceAll("'", "\\'")}'`,
    "mimeType='application/vnd.google-apps.folder'",
    `'${parentFolderId}' in parents`,
    'trashed=false'
  ].join(' and ');
  const search = await googleJson(
    `${GOOGLE_DRIVE_URL}/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=1`,
    accessToken
  );
  if (search.files?.[0]?.id) return search.files[0].id;
  const created = await googleJson(`${GOOGLE_DRIVE_URL}/drive/v3/files?fields=id,name,webViewLink`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentFolderId]
    })
  });
  return created.id;
}

async function uploadFile(accessToken, folderId, fileName, mimeType, base64) {
  const boundary = `----droplag-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType,
    parents: [folderId]
  });
  const media = Buffer.from(base64, 'base64');
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    media,
    Buffer.from(`\r\n--${boundary}--`)
  ]);
  return googleJson(`${GOOGLE_DRIVE_URL}/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body
  });
}

function dataUrlParts(dataUrl) {
  const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

export async function uploadDeliveryProofToGoogleDrive({
  env = process.env,
  deliveryId,
  deliveryName,
  customerName,
  driverNotes,
  customerSignature,
  customerPhoto,
  deliveredAt,
  riderId,
  deliveryCodeVerified
}) {
  const configuration = googleDriveConfiguration(env);
  if (!configuration) return { status: 'not_configured' };

  const accessToken = await googleAccessToken(configuration.serviceAccount);
  const safeName = Array.from(String(deliveryName || 'Delivery'))
    .map(character => /[<>:"/\\|?*]/.test(character) || character.charCodeAt(0) < 32
      ? '-'
      : character)
    .join('')
    .trim()
    .slice(0, 100) || 'Delivery';
  const folderName = `${safeName} - ${deliveryId}`;
  const folderId = await findOrCreateFolder(accessToken, configuration.parentFolderId, folderName);
  const uploaded = [];

  const signature = dataUrlParts(customerSignature);
  if (signature) {
    uploaded.push(await uploadFile(
      accessToken,
      folderId,
      'customer-signature.png',
      'image/png',
      signature.base64
    ));
  }
  if (customerPhoto) {
    const photo = dataUrlParts(customerPhoto);
    if (photo) {
      const extension = photo.mimeType === 'image/png'
        ? 'png'
        : photo.mimeType === 'image/webp'
          ? 'webp'
          : 'jpg';
      uploaded.push(await uploadFile(
        accessToken,
        folderId,
        `delivery-photo.${extension}`,
        photo.mimeType,
        photo.base64
      ));
    }
  }
  const manifest = {
    deliveryId,
    deliveryName,
    deliveredAt,
    riderId,
    customerName,
    driverNotes,
    deliveryCodeVerified,
    files: uploaded.map(file => ({
      id: file.id,
      name: file.name,
      webViewLink: file.webViewLink || null
    }))
  };
  const manifestFile = await uploadFile(
    accessToken,
    folderId,
    'delivery-proof.json',
    'application/json',
    Buffer.from(JSON.stringify(manifest, null, 2)).toString('base64')
  );
  return {
    status: 'uploaded',
    folderId,
    folderName,
    manifestFileId: manifestFile.id,
    manifestUrl: manifestFile.webViewLink || null,
    files: [...uploaded, manifestFile]
  };
}
