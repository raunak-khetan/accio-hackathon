import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { signToken } from '../../src/middleware/auth.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';

const riderId = '11111111-1111-4111-8111-111111111111';
const otherRiderId = '22222222-2222-4222-8222-222222222222';
const riderToken = signToken({ id: riderId, role: 'rider' });
const otherRiderToken = signToken({ id: otherRiderId, role: 'rider' });

describe('POST /api/riders/:id/location integration', () => {
  afterAll(async () => {
    if (redis.status === 'ready') {
      await redis.zrem(RIDERS_GEO_KEY, riderId, otherRiderId);
      await redis.zrem(RIDERS_LASTSEEN_KEY, riderId, otherRiderId);
    }
    await closeRedis();
  });

  it('returns 401 when no token is provided', async () => {
    const res = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .send({ lat: 12.9716, lng: 77.5946 });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 403 when updating another rider location', async () => {
    const res = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${otherRiderToken}`)
      .send({ lat: 12.9716, lng: 77.5946 });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 400 for invalid coordinates', async () => {
    const badLat = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ lat: 95, lng: 77.5946 });

    expect(badLat.status).toBe(400);
    expect(badLat.body.error.code).toBe('VALIDATION_ERROR');

    const badLng = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ lat: 12.9716, lng: 200 });

    expect(badLng.status).toBe(400);
    expect(badLng.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('saves location in both Redis keys on a valid ping', async () => {
    const res = await request(app)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ lat: 12.9716, lng: 77.5946 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const [geoPos, lastSeen] = await Promise.all([
      redis.geopos(RIDERS_GEO_KEY, riderId),
      redis.zscore(RIDERS_LASTSEEN_KEY, riderId),
    ]);

    expect(geoPos[0]).not.toBeNull();
    expect(Number(geoPos[0][0])).toBeCloseTo(77.5946, 3);
    expect(Number(geoPos[0][1])).toBeCloseTo(12.9716, 3);
    expect(Number(lastSeen)).toBeGreaterThan(0);
  });

  it('handles 2000 sequential pings quickly', async () => {
    const startMs = Date.now();
    for (let i = 0; i < 2000; i += 1) {
      await saveLocation(riderId, 12.9716, 77.5946);
    }
    const elapsedMs = Date.now() - startMs;
    console.log(`2000 sequential pings completed in ${elapsedMs}ms`);
    expect(elapsedMs).toBeLessThan(10000);
  });
});
