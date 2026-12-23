import { createHmac } from 'node:crypto';

export async function requestJson(
  baseUrl,
  path,
  { method = 'GET', token, headers = {}, body } = {},
) {
  const finalHeaders = { ...headers };
  if (token) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }

  let rawBody;
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: finalHeaders,
    body: rawBody,
  });

  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    body: parsed,
  };
}

export function signWebhook(rawBody, secret) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

export async function sendSignedWebhook(baseUrl, payload, secret) {
  const rawBody = JSON.stringify(payload);
  return requestJson(baseUrl, '/api/payments/webhook', {
    method: 'POST',
    headers: {
      'X-Signature': signWebhook(rawBody, secret),
    },
    body: rawBody,
  });
}
