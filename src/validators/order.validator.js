import { z } from 'zod';
import { ORDER_STATES } from '../services/stateMachine.js';

export const orderIdParamSchema = z.object({
  id: z.string().uuid(),
});

const orderItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  quantity: z.number().int().positive(),
  unit_price_paise: z.number().int().nonnegative(),
});

export const createOrderSchema = z
  .object({
    restaurant_id: z.string().uuid(),
    items: z.array(orderItemSchema).min(1),
    delivery_lat: z.number().min(-90).max(90).optional(),
    delivery_lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (data) =>
      (data.delivery_lat === undefined) === (data.delivery_lng === undefined),
    {
      message: 'delivery_lat and delivery_lng must be provided together',
      path: ['delivery_lat'],
    },
  );

export const updateOrderStatusSchema = z.object({
  status: z.enum([
    ORDER_STATES.PLACED,
    ORDER_STATES.ACCEPTED,
    ORDER_STATES.READY,
    ORDER_STATES.PICKED_UP,
    ORDER_STATES.DELIVERED,
    ORDER_STATES.CANCELLED,
  ]),
});
