import { Router } from 'express';
import { z } from 'zod';
import { isValidDateString, requireGatewayUser, validateRequest } from '@booking-sport/shared';

const createInternalPaymentSchema = z.object({
  order_id: z.string().trim().min(5).max(80),
  booking_id: z.string().uuid(),
  owner_id: z.string().uuid(),
  field_id: z.string().uuid(),
  user_id: z.string().uuid(),
  amount: z.number().int().positive().max(1_000_000_000),
  customer_name: z.string().trim().min(1).max(120).optional(),
  customer_email: z.string().trim().email().max(150).optional(),
  field_name: z.string().trim().min(1).max(150).optional(),
});

const webhookSchema = z
  .object({
    order_id: z.string().min(1).max(100),
    status_code: z.string().min(1).max(10),
    gross_amount: z.string().min(1).max(40),
    signature_key: z.string().min(16).max(256),
    transaction_status: z.string().min(1).max(40),
    fraud_status: z.string().max(40).optional().nullable(),
    payment_type: z.string().max(60).optional().nullable(),
  })
  .passthrough();

const bookingIdParamSchema = z.object({
  bookingId: z.string().uuid('bookingId harus berupa UUID yang valid'),
});

const orderIdParamSchema = z.object({
  orderId: z.string().trim().min(3).max(100),
});

const reportQuerySchema = z.object({
  owner_id: z.string().uuid('owner_id harus berupa UUID yang valid'),
  dari: z.string().refine(isValidDateString, 'Format dari harus YYYY-MM-DD'),
  sampai: z.string().refine(isValidDateString, 'Format sampai harus YYYY-MM-DD'),
});

export function createPaymentRouter(controller) {
  const router = Router();

  // Midtrans webhook (routed by api-gateway without JWT; authenticated via SHA-512 + service token)
  router.post(
    '/payments/webhook',
    validateRequest({ body: webhookSchema }),
    controller.handleWebhook
  );

  // Customer / owner inspects payment status & redirect_url for a booking
  router.get(
    '/payments/booking/:bookingId',
    requireGatewayUser(),
    validateRequest({ params: bookingIdParamSchema }),
    controller.getPaymentByBookingId
  );

  // Internal service endpoints
  router.post(
    '/internal/payments',
    validateRequest({ body: createInternalPaymentSchema }),
    controller.createInternalPayment
  );
  router.post(
    '/internal/payments/:orderId/reconcile-expire',
    validateRequest({ params: orderIdParamSchema }),
    controller.reconcileExpire
  );
  router.get(
    '/internal/payments/report',
    validateRequest({ query: reportQuerySchema }),
    controller.getOwnerReport
  );

  return router;
}

