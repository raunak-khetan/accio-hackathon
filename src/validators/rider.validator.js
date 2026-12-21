import { z } from 'zod';

export const riderIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const riderOfferParamsSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
});
