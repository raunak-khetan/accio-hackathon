import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from '../../src/services/signature.service.js';

const SECRET = 'whsec_aiopen_r2_test';
const NOW = 1700000500;
const BODY = JSON.stringify({
  id: 'evt_1',
  type: 'payment.succeeded',
  data: { order_id: '00000000-0000-4000-8000-000000000001', amount: 30000 },
});

function buildHeader(body, timestamp, secret) {
  const sig = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

describe('signature.service verifySignature', () => {
  it('accepts a valid signature within 300 seconds', () => {
    const header = buildHeader(BODY, NOW - 10, SECRET);
    expect(verifySignature(BODY, header, SECRET, NOW)).toBe(true);
  });

  it('rejects a signature created with the wrong secret', () => {
    const header = buildHeader(BODY, NOW, 'wrong_secret');
    expect(verifySignature(BODY, header, SECRET, NOW)).toBe(false);
  });

  it('rejects a tampered body', () => {
    const header = buildHeader(BODY, NOW, SECRET);
    const tampered = BODY.replace('30000', '100');
    expect(verifySignature(tampered, header, SECRET, NOW)).toBe(false);
  });

  it('rejects a timestamp older than 300 seconds', () => {
    const header = buildHeader(BODY, NOW - 301, SECRET);
    expect(verifySignature(BODY, header, SECRET, NOW)).toBe(false);
  });

  it('rejects a timestamp in the future', () => {
    const header = buildHeader(BODY, NOW + 1, SECRET);
    expect(verifySignature(BODY, header, SECRET, NOW)).toBe(false);
  });

  it('rejects malformed headers', () => {
    expect(verifySignature(BODY, 'invalid-header', SECRET, NOW)).toBe(false);
    expect(verifySignature(BODY, `t=${NOW},v1=nothex`, SECRET, NOW)).toBe(false);
    expect(verifySignature(BODY, `t=abc,v1=deadbeef`, SECRET, NOW)).toBe(false);
    expect(verifySignature(BODY, `t=${NOW},v1=abcd`, SECRET, NOW)).toBe(false);
  });

  it('rejects missing or non-string headers without throwing', () => {
    expect(verifySignature(BODY, undefined, SECRET, NOW)).toBe(false);
    expect(verifySignature(BODY, null, SECRET, NOW)).toBe(false);
    expect(verifySignature(BODY, '', SECRET, NOW)).toBe(false);
  });
});
