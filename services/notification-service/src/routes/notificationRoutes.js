import { Router } from 'express';
import { z } from 'zod';
import { validateRequest } from '@booking-sport/shared';

const noCrlf = (val) => !/[\r\n]/.test(val);

const sendEmailSchema = z.object({
  to: z.string().trim().email('Alamat email tujuan tidak valid').max(150).refine(noCrlf, 'Email tidak valid'),
  template: z.enum(['booking_confirmed', 'booking_expired']),
  data: z.object({
    order_id: z.string().trim().min(3).max(80).refine(noCrlf, 'order_id tidak valid'),
    customer_name: z.string().trim().min(1).max(120),
    venue_name: z.string().trim().min(1).max(150),
    field_name: z.string().trim().min(1).max(150),
    tanggal: z.string().trim().min(8).max(20),
    jam_mulai: z.string().trim().min(4).max(10),
    jam_selesai: z.string().trim().min(4).max(10),
    total_amount: z.number().int().nonnegative().default(0),
    dp_amount: z.number().int().nonnegative().default(0),
  }),
});

export function createNotificationRouter(controller) {
  const router = Router();
  router.post(
    '/notifications/email',
    validateRequest({ body: sendEmailSchema }),
    controller.sendEmail
  );
  return router;
}

