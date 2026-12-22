function termiiEmailEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(String(baseUrl || '').trim());
  } catch {
    throw new TypeError('Termii base URL is not configured correctly.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new TypeError('Termii base URL must be a secure HTTPS URL.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/templates/send-email`;
  url.search = '';
  url.hash = '';
  return url;
}

export async function sendTermiiEmail({
  apiKey,
  baseUrl,
  emailConfigurationId,
  templateId,
  email,
  subject,
  variables,
  fetchImpl = fetch
}) {
  const key = String(apiKey || '').trim();
  const configurationId = String(emailConfigurationId || '').trim();
  const emailTemplateId = String(templateId || '').trim();
  const recipient = String(email || '').trim();
  const title = String(subject || '').trim();
  if (!key || !configurationId || !emailTemplateId || !baseUrl) {
    const error = new Error('Termii email is not fully configured on the server.');
    error.status = 503;
    throw error;
  }
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)
    || !title
    || !variables
    || typeof variables !== 'object'
    || Array.isArray(variables)
    || Object.values(variables).some(value => !['string', 'number'].includes(typeof value))
  ) {
    throw new TypeError('The Termii email recipient, subject, or template variables are invalid.');
  }

  const response = await fetchImpl(termiiEmailEndpoint(baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      api_key: key,
      email_configuration_id: configurationId,
      template_id: emailTemplateId,
      email: recipient,
      subject: title,
      variables
    }),
    signal: AbortSignal.timeout(10_000)
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error('Termii returned an invalid email response.');
    error.status = 503;
    throw error;
  }
  if (!response.ok || typeof payload?.message_id !== 'string' || !payload.message_id) {
    const error = new Error(`Termii could not accept the email request (HTTP ${response.status}).`);
    error.status = 503;
    throw error;
  }
  return { messageId: payload.message_id };
}
