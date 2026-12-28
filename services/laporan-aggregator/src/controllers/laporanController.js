import { asyncHandler } from '@booking-sport/shared';

export function createLaporanController(laporanService) {
  return {
    getReport: asyncHandler(async (req, res) => {
      // STRICT SECURITY: owner_id is ALWAYS derived from verified JWT claims (req.user.id),
      // NEVER from req.query or req.params!
      const report = await laporanService.getOwnerReport({
        ownerId: req.user.id,
        dari: req.query.dari,
        sampai: req.query.sampai,
        requestId: req.requestId,
      });
      res.status(200).json({ data: report });
    }),
  };
}

