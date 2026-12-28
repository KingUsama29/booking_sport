import { asyncHandler } from '@booking-sport/shared';

export function createBookingController(bookingService) {
  return {
    createReservation: asyncHandler(async (req, res) => {
      const booking = await bookingService.createReservation({
        user: req.user,
        payload: req.body,
        requestId: req.requestId,
      });
      res.status(201).json({ data: booking });
    }),

    listMyReservations: asyncHandler(async (req, res) => {
      const bookings = await bookingService.listMyReservations(req.user.id);
      res.status(200).json({ data: bookings });
    }),

    getReservationById: asyncHandler(async (req, res) => {
      const booking = await bookingService.getReservationById(req.params.id, req.user);
      res.status(200).json({ data: booking });
    }),

    confirmBookingInternal: asyncHandler(async (req, res) => {
      const result = await bookingService.confirmBookingInternal(req.params.id, {
        reason: req.body?.reason,
        requestId: req.requestId,
      });
      res.status(200).json({ data: result });
    }),

    expireBookingInternal: asyncHandler(async (req, res) => {
      const result = await bookingService.expireBookingInternal(req.params.id, {
        reason: req.body?.reason,
        requestId: req.requestId,
      });
      res.status(200).json({ data: result });
    }),

    getOccupiedSlotsInternal: asyncHandler(async (req, res) => {
      const fieldIds = req.query.field_ids
        ? req.query.field_ids
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : null;
      const slots = await bookingService.getOccupiedSlotsInternal({
        tanggal: req.query.tanggal,
        fieldIds,
      });
      res.status(200).json({ data: slots });
    }),

    getOwnerReportInternal: asyncHandler(async (req, res) => {
      const report = await bookingService.getOwnerReportInternal({
        ownerId: req.query.owner_id,
        dari: req.query.dari,
        sampai: req.query.sampai,
      });
      res.status(200).json({ data: report });
    }),
  };
}

