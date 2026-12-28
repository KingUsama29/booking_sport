import { Router } from 'express';
import { z } from 'zod';
import { isValidDateString, requireGatewayUser, validateRequest } from '@booking-sport/shared';

const startHourRegex = /^([01]\d|2[0-3]):00(?::00)?$/;
const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createReservationSchema = z.object({
  field_id: z.string().uuid('field_id harus berupa UUID yang valid'),
  tanggal: z.string().refine(isValidDateString, 'Format tanggal harus YYYY-MM-DD'),
  jam_mulai: z.string().regex(startHourRegex, 'jam_mulai harus kelipatan jam bulat (HH:00)'),
  durasi_jam: z.number().int().min(1, 'Durasi minimal 1 jam').max(16, 'Durasi maksimal 16 jam'),
});

const idParamSchema = z.object({
  id: z.string().uuid('ID reservasi harus berupa UUID yang valid'),
});

const transitionBodySchema = z
  .object({
    order_id: z.string().trim().min(3).max(100).optional(),
    reason: z.string().trim().max(120).optional(),
  })
  .optional()
  .default({});

const occupiedSlotsQuerySchema = z.object({
  tanggal: z.string().refine(isValidDateString, 'Format tanggal harus YYYY-MM-DD'),
  field_ids: z
    .string()
    .optional()
    .refine((val) => {
      if (!val) return true;
      const parts = val.split(',').map((s) => s.trim()).filter(Boolean);
      return parts.length <= 100 && parts.every((id) => uuidRegex.test(id));
    }, 'field_ids maksimal 100 UUID yang valid'),
});

const reportQuerySchema = z.object({
  owner_id: z.string().uuid('owner_id harus berupa UUID yang valid'),
  dari: z.string().refine(isValidDateString, 'Format dari harus YYYY-MM-DD'),
  sampai: z.string().refine(isValidDateString, 'Format sampai harus YYYY-MM-DD'),
});

export function createBookingRouter(controller) {
  const router = Router();

  // Public (JWT-authenticated via API Gateway)
  router.post(
    '/reservasi',
    requireGatewayUser(['customer', 'owner']),
    validateRequest({ body: createReservationSchema }),
    controller.createReservation
  );
  router.get('/reservasi', requireGatewayUser(['customer', 'owner']), controller.listMyReservations);
  router.get(
    '/reservasi/:id',
    requireGatewayUser(['customer', 'owner']),
    validateRequest({ params: idParamSchema }),
    controller.getReservationById
  );

  // Internal service-to-service endpoints
  router.post(
    '/internal/bookings/:id/confirm',
    validateRequest({ params: idParamSchema, body: transitionBodySchema }),
    controller.confirmBookingInternal
  );
  router.post(
    '/internal/bookings/:id/expire',
    validateRequest({ params: idParamSchema, body: transitionBodySchema }),
    controller.expireBookingInternal
  );
  router.get(
    '/internal/bookings/occupied-slots',
    validateRequest({ query: occupiedSlotsQuerySchema }),
    controller.getOccupiedSlotsInternal
  );
  router.get(
    '/internal/bookings/report',
    validateRequest({ query: reportQuerySchema }),
    controller.getOwnerReportInternal
  );

  return router;
}
