import { config } from '../config/index.js';
import { redis } from '../config/redis.js';
import { AppError } from '../utils/AppError.js';

function isRateLimitDisabled() {
  return process.env.RATE_LIMIT_ENABLED === 'false' || !config.rateLimitEnabled;
}

export function rateLimit({ windowSeconds, max, keyFunction }) {
  return async (request, response, next) => {
    if (isRateLimitDisabled()) {
      next();
      return;
    }

    const key = keyFunction(request);
    let count;
    let ttl;

    try {
      count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, windowSeconds);
        ttl = windowSeconds;
      } else {
        ttl = await redis.ttl(key);
        if (ttl < 0) {
          await redis.expire(key, windowSeconds);
          ttl = windowSeconds;
        }
      }
    } catch {
      next();
      return;
    }

    response.setHeader('X-RateLimit-Limit', String(max));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - count)));

    if (count > max) {
      response.setHeader('Retry-After', String(ttl > 0 ? ttl : windowSeconds));
      next(
        new AppError({
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests, please try again later',
        }),
      );
      return;
    }

    next();
  };
}
