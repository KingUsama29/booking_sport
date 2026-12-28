import { Router } from 'express';
import { z } from 'zod';
import { isValidDateString, validateRequest } from '@booking-sport/shared';

const startHourRegex = /^([01]\d|2[0-3]):00(?::00)?$/;
const endHourRegex = /^(([01]\d|2[0-3]):00|24:00)(?::00)?$/;

const tariffSchema = z.object({
  harga_reguler: z.number().int().positive().max(100_000_000),
  harga_peak: z.number().int().positive().max(100_000_000),
  peak_start: z.string().regex(startHourRegex, 'Format peak_start harus HH:00'),
  peak_end: z.string().regex(endHourRegex, 'Format peak_end harus HH:00'),
});

const calculateItemSchema = z.object({
  tanggal: z.string().refine(isValidDateString, 'Format tanggal tidak valid (YYYY-MM-DD)'),
  jam_mulai: z.string().regex(startHourRegex, 'jam_mulai harus kelipatan jam bulat (HH:00)'),
  durasi_jam: z.number().int().min(1, 'Durasi minimal 1 jam').max(16, 'Durasi maksimal 16 jam'),
  tariff: tariffSchema,
});

const calculateBatchSchema = z.object({
  items: z
    .array(
      calculateItemSchema.extend({
        key: z.string().min(1).max(200),
      })
    )
    .min(1)
    .max(500),
});

export function createPricingRouter(controller) {
  const router = Router();

  router.post(
    '/pricing/calculate',
    validateRequest({ body: calculateItemSchema }),
    controller.calculate
  );

  router.post(
    '/pricing/calculate-batch',
    validateRequest({ body: calculateBatchSchema }),
    controller.calculateBatch
  );

  return router;
}

