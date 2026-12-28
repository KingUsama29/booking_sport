import { asyncHandler } from '@booking-sport/shared';

export function createPaymentController(paymentService) {
  return {
    createInternalPayment: asyncHandler(async (req, res) => {
      const payment = await paymentService.createPayment(req.body);
      res.status(201).json({ data: payment });
    }),

    getPaymentByBookingId: asyncHandler(async (req, res) => {
      const payment = await paymentService.getPaymentByBookingId(req.params.bookingId, req.user);
      res.status(200).json({ data: payment });
    }),

    handleWebhook: asyncHandler(async (req, res) => {
      const result = await paymentService.handleWebhook(req.body, { requestId: req.requestId });
      res.status(200).json({ data: result });
    }),

    reconcileExpire: asyncHandler(async (req, res) => {
      const result = await paymentService.reconcileForExpiration(req.params.orderId);
      res.status(200).json({ data: result });
    }),

    getOwnerReport: asyncHandler(async (req, res) => {
      const report = await paymentService.getOwnerReport({
        ownerId: req.query.owner_id,
        dari: req.query.dari,
        sampai: req.query.sampai,
      });
      res.status(200).json({ data: report });
    }),
  };
}

