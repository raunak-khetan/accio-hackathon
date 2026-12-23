import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_AGE_SECONDS = 300;
const HEX_PATTERN = /^[0-9a-f]+$/i;

function parseSignatureHeader(header) {
  if (typeof header !== 'string' || header.trim() === '') {
    return null;
  }

  let timestampRaw;
  let signatureHex;

  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=');
    if (key === 't') {
      timestampRaw = value;
    } else if (key === 'v1') {
      signatureHex = value;
    }
  }

  if (!timestampRaw || !signatureHex) {
    return null;
  }

  if (!/^\d+$/.test(timestampRaw)) {
    return null;
  }

  const timestamp = Number(timestampRaw);
  if (!Number.isSafeInteger(timestamp)) {
    return null;
  }

  if (signatureHex.length % 2 !== 0 || !HEX_PATTERN.test(signatureHex)) {
    return null;
  }

  return { timestamp, signatureHex };
}

export function verifySignature(
  rawBody,
  header,
  secret,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  try {
    if (typeof secret !== 'string' || secret.length === 0) {
      return false;
    }

    if (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) {
      return false;
    }

    const parsed = parseSignatureHeader(header);
    if (!parsed) {
      return false;
    }

    const { timestamp, signatureHex } = parsed;
    if (timestamp > nowSeconds || nowSeconds - timestamp > MAX_AGE_SECONDS) {
      return false;
    }

    const bodyText = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : rawBody;
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${bodyText}`)
      .digest();
    const actual = Buffer.from(signatureHex, 'hex');

    if (expected.length !== actual.length) {
      return false;
    }

    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
