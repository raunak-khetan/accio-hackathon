import Redis from 'ioredis';
import { config } from './index.js';

export const redis = new Redis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
});

export function createBullMqConnection() {
  return new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });
}

export async function closeRedis() {
  if (redis.status === 'end' || redis.status === 'wait') {
    return;
  }

  await redis.quit();
}
