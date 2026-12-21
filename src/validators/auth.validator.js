import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  full_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(1).max(30).optional(),
  default_lat: z.number().min(-90).max(90).optional(),
  default_lng: z.number().min(-180).max(180).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});
