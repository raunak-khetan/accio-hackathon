import { Router } from 'express';
import { config } from '../config/index.js';
import * as supportController from '../controllers/support.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { AppError } from '../utils/AppError.js';
import { askSupportSchema } from '../validators/support.validator.js';

const supportAskLimiter = rateLimit({
  windowSeconds: 60,
  max: config.supportAsksPerMinute,
  keyFunction: (request) => `rl:support:${request.user.id}`,
});

function validateAskBody(request, _response, next) {
  const result = askSupportSchema.safeParse(request.body);
  if (!result.success) {
    next(
      new AppError({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: result.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      }),
    );
    return;
  }

  request.body = result.data;
  next();
}

export const supportRouter = Router();

supportRouter.get('/delays', requireAuth('admin'), supportController.getDelays);

supportRouter.post(
  '/ask',
  requireAuth('customer', 'admin'),
  validateAskBody,
  supportAskLimiter,
  supportController.ask,
);
