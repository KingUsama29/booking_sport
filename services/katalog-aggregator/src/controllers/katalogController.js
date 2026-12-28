import { asyncHandler } from '@booking-sport/shared';

export function createKatalogController(katalogService) {
  return {
    getKatalog: asyncHandler(async (req, res) => {
      const data = await katalogService.getKatalog({
        tanggal: req.query.tanggal,
        jenis: req.query.jenis,
        kota: req.query.kota,
        requestId: req.requestId,
      });
      res.status(200).json({ data });
    }),
  };
}

