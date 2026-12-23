import { Router } from 'express';
import * as riderController from '../controllers/rider.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AppError } from '../utils/AppError.js';
import {
  riderIdParamSchema,
  riderOfferParamsSchema,
  updateLocationSchema,
} from '../validators/rider.validator.js';

function requireSameRider(request, _response, next) {
  if (request.user.id !== request.params.id) {
    next(
      new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'You can only act on your own rider account',
      }),
    );
    return;
  }

  next();
}

function validateLocationBody(request, _response, next) {
  const result = updateLocationSchema.safeParse(request.body);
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

export const riderRouter = Router();

riderRouter.get(
  '/:id/offers',
  requireAuth('rider', 'admin'),
  validate(riderIdParamSchema, 'params'),
  riderController.getOffers,
);

riderRouter.post(
  '/:id/offers/:offerId/accept',
  requireAuth('rider'),
  validate(riderOfferParamsSchema, 'params'),
  requireSameRider,
  riderController.acceptOffer,
);

riderRouter.post(
  '/:id/location',
  requireAuth('rider'),
  validate(riderIdParamSchema, 'params'),
  requireSameRider,
  validateLocationBody,
  riderController.updateLocation,
);
