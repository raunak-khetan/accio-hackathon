import { z } from 'zod';

export const paymentWebhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().int().nonnegative(),
  }),
});
