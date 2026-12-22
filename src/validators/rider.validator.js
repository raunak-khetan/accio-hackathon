import { z } from 'zod';

export const riderIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const riderOfferParamsSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
});

export const updateLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
