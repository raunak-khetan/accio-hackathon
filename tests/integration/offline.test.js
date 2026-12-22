import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.RIDER_OFFLINE_SECONDS = '2';
});

import { closeRedis, redis } from '../../src/config/redis.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  findNearestRiders,
  isRiderOnline,
  removeOfflineRiders,
  saveLocation,
} from '../../src/services/location.service.js';

const testRiders = [
  '33333333-3333-4333-8333-333333333331',
  '33333333-3333-4333-8333-333333333332',
  '33333333-3333-4333-8333-333333333333',
  '33333333-3333-4333-8333-333333333334',
];

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('Offline detection and nearest riders integration', () => {
  beforeEach(async () => {
    await redis.zrem(RIDERS_GEO_KEY, ...testRiders);
    await redis.zrem(RIDERS_LASTSEEN_KEY, ...testRiders);
  });

  afterAll(async () => {
    if (redis.status === 'ready') {
      await redis.zrem(RIDERS_GEO_KEY, ...testRiders);
      await redis.zrem(RIDERS_LASTSEEN_KEY, ...testRiders);
    }
    await closeRedis();
  });

  it('returns three riders sorted nearest first and excludes riders outside radius', async () => {
    const [nearRider, midRider, farInRadiusRider, outOfRadiusRider] = testRiders;

    await saveLocation(farInRadiusRider, 12.99, 77.61);
    await saveLocation(nearRider, 12.972, 77.595);
    await saveLocation(midRider, 12.98, 77.6);
    await saveLocation(outOfRadiusRider, 13.2, 77.8);

    const nearest = await findNearestRiders(12.9716, 77.5946, 5, 10);

    expect(nearest.map((r) => r.riderId)).toEqual([
      nearRider,
      midRider,
      farInRadiusRider,
    ]);
    expect(nearest[0].distanceKm).toBeLessThan(nearest[1].distanceKm);
    expect(nearest[1].distanceKm).toBeLessThan(nearest[2].distanceKm);
  });

  it('removes a rider who stops pinging while keeping an active rider, and restores on new ping', async () => {
    const [staleRider, activeRider] = testRiders;

    await saveLocation(staleRider, 12.972, 77.595);
    await saveLocation(activeRider, 12.973, 77.596);

    await sleep(1100);
    await saveLocation(activeRider, 12.973, 77.596);
    await sleep(1100);

    const removed = await removeOfflineRiders();
    expect(removed).toContain(staleRider);
    expect(removed).not.toContain(activeRider);

    expect(await isRiderOnline(staleRider)).toBe(false);
    expect(await isRiderOnline(activeRider)).toBe(true);

    const onlineOnly = await findNearestRiders(12.9716, 77.5946, 5, 10);
    expect(onlineOnly.map((r) => r.riderId)).toEqual([activeRider]);

    await saveLocation(staleRider, 12.972, 77.595);
    expect(await isRiderOnline(staleRider)).toBe(true);

    const restored = await findNearestRiders(12.9716, 77.5946, 5, 10);
    expect(restored.map((r) => r.riderId)).toEqual([staleRider, activeRider]);
  });
});
