import { z } from 'zod';

export const askSupportSchema = z.object({
  question: z.string().trim().min(1).max(500),
  order_id: z.string().uuid().optional(),
});
