import { config } from '../config/index.js';
import { redis } from '../config/redis.js';

export const RIDERS_GEO_KEY = 'riders:geo';
export const RIDERS_LASTSEEN_KEY = 'riders:lastseen';

export async function saveLocation(riderId, lat, lng) {
  const nowMs = Date.now();
  const payload = JSON.stringify({
    lat,
    lng,
    at: new Date(nowMs).toISOString(),
  });
  const pipeline = redis.pipeline();
  pipeline.geoadd(RIDERS_GEO_KEY, lng, lat, riderId);
  pipeline.zadd(RIDERS_LASTSEEN_KEY, nowMs, riderId);
  pipeline.publish(`rider:${riderId}:location`, payload);
  await pipeline.exec();
}

export async function getRiderLocation(riderId) {
  const [pos] = await redis.geopos(RIDERS_GEO_KEY, riderId);
  if (!pos) {
    return null;
  }

  return {
    lng: Number(pos[0]),
    lat: Number(pos[1]),
  };
}

export async function isRiderOnline(riderId) {
  const score = await redis.zscore(RIDERS_LASTSEEN_KEY, riderId);
  if (score === null) {
    return false;
  }

  const cutoffMs = Date.now() - config.riderOfflineSeconds * 1000;
  return Number(score) >= cutoffMs;
}

export async function findNearestRiders(lat, lng, radiusKm, limit) {
  if (limit <= 0) {
    return [];
  }

  const matches = await redis.geosearch(
    RIDERS_GEO_KEY,
    'FROMLONLAT',
    lng,
    lat,
    'BYRADIUS',
    radiusKm,
    'km',
    'ASC',
    'WITHDIST',
    'COUNT',
    limit * 2,
  );

  if (matches.length === 0) {
    return [];
  }

  const cutoffMs = Date.now() - config.riderOfflineSeconds * 1000;
  const pipeline = redis.pipeline();
  for (const [riderId] of matches) {
    pipeline.zscore(RIDERS_LASTSEEN_KEY, riderId);
  }
  const scores = await pipeline.exec();

  const onlineRiders = [];
  for (let i = 0; i < matches.length; i += 1) {
    const [riderId, distanceText] = matches[i];
    const [err, score] = scores[i];
    if (err || score === null || Number(score) < cutoffMs) {
      continue;
    }

    onlineRiders.push({
      riderId,
      distanceKm: Number(distanceText),
    });

    if (onlineRiders.length >= limit) {
      break;
    }
  }

  return onlineRiders;
}

export async function removeOfflineRiders() {
  const cutoffMs = Date.now() - config.riderOfflineSeconds * 1000;
  const offlineIds = await redis.zrangebyscore(
    RIDERS_LASTSEEN_KEY,
    '-inf',
    `(${cutoffMs}`,
  );

  if (offlineIds.length === 0) {
    return [];
  }

  const pipeline = redis.pipeline();
  pipeline.zrem(RIDERS_LASTSEEN_KEY, ...offlineIds);
  pipeline.zrem(RIDERS_GEO_KEY, ...offlineIds);
  await pipeline.exec();

  return offlineIds;
}
