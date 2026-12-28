import { Router } from 'express';
import { z } from 'zod';
import { isValidDateString, validateRequest } from '@booking-sport/shared';

const katalogQuerySchema = z.object({
  tanggal: z.string().refine(isValidDateString, 'Parameter tanggal wajib berformat YYYY-MM-DD'),
  jenis: z.enum(['futsal', 'badminton', 'mini_soccer']).optional(),
  kota: z.string().trim().max(80).optional(),
});

export function createKatalogRouter(controller) {
  const router = Router();
  router.get('/katalog', validateRequest({ query: katalogQuerySchema }), controller.getKatalog);
  return router;
}

