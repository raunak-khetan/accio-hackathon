import { z } from 'zod';

export const createActorsSchema = z.object({
  riders: z.number().int().min(0).max(5000).default(0),
  restaurants: z.number().int().min(0).max(5000).default(0),
  customers: z.number().int().min(0).max(5000).default(0),
  near: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .default({ lat: 12.9716, lng: 77.5946 }),
  rider_capacity: z.number().int().positive().default(1),
});
