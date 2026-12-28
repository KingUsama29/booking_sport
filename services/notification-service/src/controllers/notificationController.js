import { asyncHandler } from '@booking-sport/shared';

export function createNotificationController(notificationService) {
  return {
    sendEmail: asyncHandler(async (req, res) => {
      const result = await notificationService.sendEmail(req.body);
      res.status(200).json({ data: result });
    }),
  };
}

