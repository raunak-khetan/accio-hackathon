import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { config } from '../../src/config/index.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { signToken } from '../../src/middleware/auth.js';

async function clearRateLimitKeys() {
  const keys = await redis.keys('rl:*');
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}

describe('Rate limiting integration', () => {
  const originalRateLimitEnabled = process.env.RATE_LIMIT_ENABLED;

  beforeEach(async () => {
    process.env.RATE_LIMIT_ENABLED = 'true';
    await clearRateLimitKeys();
  });

  afterEach(() => {
    process.env.RATE_LIMIT_ENABLED = originalRateLimitEnabled;
  });

  afterAll(async () => {
    if (redis.status === 'ready') {
      await clearRateLimitKeys();
    }
    await closeRedis();
  });

  it('returns 429 on the 21st auth login attempt in a minute', async () => {
    for (let i = 0; i < 20; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'missing@example.com', password: 'wrong' });
      expect(res.status).toBe(401);
      expect(res.headers['x-ratelimit-limit']).toBe('20');
    }

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: 'missing@example.com', password: 'wrong' });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
  });

  it('limits write requests over 300/min with Retry-After while GET requests keep working', async () => {
    const riderId = '77777777-7777-4777-8777-777777777777';
    const riderToken = signToken({ id: riderId, role: 'rider' });

    const key = `rl:write:user:${riderId}`;
    await redis.set(key, '300', 'EX', 60);

    const blockedWrite = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ lat: 12.9716, lng: 77.5946 });

    expect(blockedWrite.status).toBe(429);
    expect(blockedWrite.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blockedWrite.headers['retry-after'])).toBeGreaterThan(0);

    const getRes = await request(app)
      .get(`/api/riders/${riderId}/offers`)
      .set('Authorization', `Bearer ${riderToken}`);

    expect(getRes.status).toBe(200);
  });

  it('never rate limits payment webhook or eval endpoints', async () => {
    const payload = JSON.stringify({
      id: 'evt-rl-test',
      type: 'payment.ignored',
      data: {
        order_id: '00000000-0000-4000-8000-000000000001',
        amount: 1000,
      },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', config.webhookSecret)
      .update(`${ts}.${payload}`)
      .digest('hex');

    for (let i = 0; i < 25; i += 1) {
      const hookRes = await request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Signature', `t=${ts},v1=${sig}`)
        .send(payload);
      expect(hookRes.status).toBe(200);

      const evalRes = await request(app)
        .post('/api/eval/actors')
        .send({ riders: 0, restaurants: 0, customers: 0 });
      expect(evalRes.status).not.toBe(429);
    }
  });

  it('disables all rate limiting when RATE_LIMIT_ENABLED=false', async () => {
    process.env.RATE_LIMIT_ENABLED = 'false';

    for (let i = 0; i < 25; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'missing@example.com', password: 'wrong' });
      expect(res.status).toBe(401);
    }
  });
});
