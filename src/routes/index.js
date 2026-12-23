import { Router } from 'express';
import { config } from '../config/index.js';
import { verifyJwtToken } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { authRouter } from './auth.routes.js';
import { evalRouter } from './eval.routes.js';
import { orderRouter } from './order.routes.js';
import { paymentRouter } from './payment.routes.js';
import { riderRouter } from './rider.routes.js';
import { supportRouter } from './support.routes.js';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function getClientIp(request) {
  return request.ip || request.socket?.remoteAddress || 'unknown';
}

function getWriteKey(request) {
  const header = request.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const user = verifyJwtToken(header.slice('Bearer '.length).trim());
      return `rl:write:user:${user.id}`;
    } catch {}
  }

  return `rl:write:ip:${getClientIp(request)}`;
}

const authRateLimiter = rateLimit({
  windowSeconds: 60,
  max: config.rateLimitAuthPerMinute,
  keyFunction: (request) => `rl:auth:${getClientIp(request)}`,
});

const writeRateLimiter = rateLimit({
  windowSeconds: 60,
  max: config.rateLimitWritesPerMinute,
  keyFunction: getWriteKey,
});

function limitWrites(request, response, next) {
  if (!WRITE_METHODS.has(request.method)) {
    next();
    return;
  }

  if (
    request.path === '/payments/webhook' ||
    request.path.startsWith('/eval/') ||
    request.path === '/eval'
  ) {
    next();
    return;
  }

  writeRateLimiter(request, response, next);
}

export const apiRouter = Router();

apiRouter.use(limitWrites);
apiRouter.use('/auth', authRateLimiter, authRouter);
apiRouter.use('/eval', evalRouter);
apiRouter.use('/orders', orderRouter);
apiRouter.use('/payments', paymentRouter);
apiRouter.use('/riders', riderRouter);
apiRouter.use('/support', supportRouter);
