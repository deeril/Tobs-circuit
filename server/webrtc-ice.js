function isValidIceServer(server) {
  const urls = Array.isArray(server?.urls) ? server.urls : [server?.urls];
  return urls.length > 0 && urls.every(url => typeof url === 'string' && url.length > 0)
    && (!server.username || typeof server.username === 'string')
    && (!server.credential || typeof server.credential === 'string');
}

export async function getXirsysIceServers({
  ident,
  secret,
  channel,
  fetchImpl = fetch
}) {
  const accountId = String(ident || '').trim();
  const accountSecret = String(secret || '');
  const channelName = String(channel || '').trim();
  if (!accountId || !accountSecret || !channelName) {
    const error = new Error('Xirsys TURN credentials are not fully configured on the server.');
    error.status = 503;
    throw error;
  }

  const authorization = Buffer.from(`${accountId}:${accountSecret}`).toString('base64');
  const url = `https://global.xirsys.net/_turn/${encodeURIComponent(channelName)}?webrtc=1&expire=3600`;
  const response = await fetchImpl(url, {
    method: 'PUT',
    headers: {
      Authorization: `Basic ${authorization}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    const error = new Error(`Xirsys could not issue temporary TURN credentials (HTTP ${response.status}).`);
    error.status = 503;
    throw error;
  }

  const payload = await response.json();
  const iceServers = payload?.s === 'ok' ? payload.v?.iceServers : null;
  if (!Array.isArray(iceServers) || iceServers.length === 0 || !iceServers.every(isValidIceServer)) {
    const error = new Error('Xirsys returned no usable temporary TURN credentials.');
    error.status = 503;
    throw error;
  }
  return iceServers;
}
