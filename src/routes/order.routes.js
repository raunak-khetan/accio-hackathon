import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createOrderSchema,
  orderIdParamSchema,
  updateOrderStatusSchema,
} from '../validators/order.validator.js';

export const orderRouter = Router();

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

orderRouter.post(
  '/:id/status',
  requireAuth('customer', 'restaurant', 'rider', 'admin'),
  validate(orderIdParamSchema, 'params'),
  validate(updateOrderStatusSchema),
  orderController.updateStatus,
);
