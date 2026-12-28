import { Router } from 'express';
import { z } from 'zod';
import { isValidDateString, requireGatewayUser, validateRequest } from '@booking-sport/shared';

const laporanQuerySchema = z.object({
  dari: z.string().refine(isValidDateString, 'Parameter dari wajib berformat YYYY-MM-DD'),
  sampai: z.string().refine(isValidDateString, 'Parameter sampai wajib berformat YYYY-MM-DD'),
});

export function createLaporanRouter(controller) {
  const router = Router();

  router.get(
    '/laporan',
    requireGatewayUser(['owner']),
    validateRequest({ query: laporanQuerySchema }),
    controller.getReport
  );

  return router;
}

