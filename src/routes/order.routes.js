import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import * as trackingController from '../controllers/tracking.controller.js';
import {
  requireAuth,
  requireAuthOrQueryToken,
} from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createOrderSchema,
  orderIdParamSchema,
  updateOrderStatusSchema,
} from '../validators/order.validator.js';

export const orderRouter = Router();

orderRouter.get(
  '/:id/track',
  requireAuthOrQueryToken('customer', 'restaurant', 'rider', 'admin'),
  validate(orderIdParamSchema, 'params'),
  trackingController.track,
);

orderRouter.post(
  '/',
  requireAuth('customer'),
  validate(createOrderSchema),
  orderController.create,
);

orderRouter.get(
  '/:id',
  requireAuth('customer', 'restaurant', 'rider', 'admin'),
  validate(orderIdParamSchema, 'params'),
  orderController.getById,
);

orderRouter.get(
  '/:id/track',
  requireAuthOrQueryToken('customer', 'restaurant', 'rider', 'admin'),
  validate(orderIdParamSchema, 'params'),
  trackingController.track,
);

orderRouter.post(
  '/:id/status',
  requireAuth('customer', 'restaurant', 'rider', 'admin'),
  validate(orderIdParamSchema, 'params'),
  validate(updateOrderStatusSchema),
  orderController.updateStatus,
);
