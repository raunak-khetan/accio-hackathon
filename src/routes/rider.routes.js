import { Router } from 'express';
import * as riderController from '../controllers/rider.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  riderIdParamSchema,
  riderOfferParamsSchema,
} from '../validators/rider.validator.js';

export const riderRouter = Router();

riderRouter.get(
  '/:id/offers',
  requireAuth('rider', 'admin'),
  validate(riderIdParamSchema, 'params'),
  riderController.getOffers,
);

riderRouter.post(
  '/:id/offers/:offerId/accept',
  requireAuth('rider', 'admin'),
  validate(riderOfferParamsSchema, 'params'),
  riderController.acceptOffer,
);
