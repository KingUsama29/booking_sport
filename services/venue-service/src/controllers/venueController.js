import { asyncHandler, forbidden, unauthorized } from '@booking-sport/shared';

export function createVenueController(venueService) {
  return {
    createVenue: asyncHandler(async (req, res) => {
      const venue = await venueService.createVenue(req.user.id, req.body);
      res.status(201).json({ data: venue });
    }),

    listVenues: asyncHandler(async (req, res) => {
      let ownerId;
      if (req.query.owner_only === 'true') {
        const headerUserId = req.headers['x-user-id'];
        if (typeof headerUserId !== 'string' || !headerUserId.trim()) {
          throw unauthorized('Autentikasi diperlukan untuk melihat daftar venue milik sendiri.', 'UNAUTHORIZED');
        }
        ownerId = headerUserId.trim();
      }
      const venues = await venueService.listVenues({ kota: req.query.kota, ownerId });
      res.status(200).json({ data: venues });
    }),

    updateVenue: asyncHandler(async (req, res) => {
      const venue = await venueService.updateVenue(req.user.id, req.params.id, req.body);
      res.status(200).json({ data: venue });
    }),

    createField: asyncHandler(async (req, res) => {
      const field = await venueService.createField(req.user.id, req.body);
      res.status(201).json({ data: field });
    }),

    listFields: asyncHandler(async (req, res) => {
      const wantsInactive = req.query.include_inactive === 'true';
      let ownerId = req.query.owner_id;

      if (wantsInactive) {
        const headerUserId = req.headers['x-user-id'];
        const headerRole = req.headers['x-user-role'];
        if (typeof headerUserId !== 'string' || !headerUserId.trim()) {
          throw unauthorized('Autentikasi diperlukan untuk melihat lapangan non-aktif.', 'UNAUTHORIZED');
        }
        if (headerRole !== 'owner') {
          throw forbidden('Hanya pemilik lapangan yang dapat melihat lapangan non-aktif miliknya.', 'FORBIDDEN');
        }
        ownerId = headerUserId.trim();
      }

      const fields = await venueService.listFields({
        jenis: req.query.jenis,
        kota: req.query.kota,
        venueId: req.query.venue_id,
        ownerId,
        includeInactive: wantsInactive,
      });
      res.status(200).json({ data: fields });
    }),

    getFieldById: asyncHandler(async (req, res) => {
      const field = await venueService.getFieldById(req.params.id);
      res.status(200).json({ data: field });
    }),

    updateField: asyncHandler(async (req, res) => {
      const field = await venueService.updateField(req.user.id, req.params.id, req.body);
      res.status(200).json({ data: field });
    }),

    deleteField: asyncHandler(async (req, res) => {
      const result = await venueService.deleteField(req.user.id, req.params.id);
      res.status(200).json({ data: result });
    }),

    listOwnerFieldsInternal: asyncHandler(async (req, res) => {
      const fields = await venueService.listOwnerFieldsInternal(req.params.ownerId);
      res.status(200).json({ data: fields });
    }),
  };
}

