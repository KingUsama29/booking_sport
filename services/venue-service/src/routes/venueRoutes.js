import { Router } from 'express';
import { z } from 'zod';
import { requireGatewayUser, validateRequest } from '@booking-sport/shared';

const startHourRegex = /^([01]\d|2[0-3]):00(?::00)?$/;
const endHourRegex = /^(([01]\d|2[0-3]):00|24:00)(?::00)?$/;
const fieldTypeEnum = z.enum(['futsal', 'badminton', 'mini_soccer']);

const venueBodySchema = z.object({
  nama: z.string().trim().min(2).max(120),
  alamat: z.string().trim().min(5).max(250),
  kota: z.string().trim().min(2).max(80),
  jam_buka: z.string().regex(startHourRegex, 'Format jam_buka harus HH:00 (00:00–23:00)').default('08:00'),
  jam_tutup: z.string().regex(endHourRegex, 'Format jam_tutup harus HH:00 (01:00–24:00)').default('22:00'),
});

const venueUpdateSchema = z
  .object({
    nama: z.string().trim().min(2).max(120).optional(),
    alamat: z.string().trim().min(5).max(250).optional(),
    kota: z.string().trim().min(2).max(80).optional(),
    jam_buka: z.string().regex(startHourRegex, 'Format jam_buka harus HH:00').optional(),
    jam_tutup: z.string().regex(endHourRegex, 'Format jam_tutup harus HH:00').optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, { message: 'Minimal satu field harus diubah' });

const tariffSchema = z.object({
  harga_reguler: z.number().int().positive().max(100_000_000),
  harga_peak: z.number().int().positive().max(100_000_000),
  peak_start: z.string().regex(startHourRegex, 'Format peak_start harus HH:00').default('18:00'),
  peak_end: z.string().regex(endHourRegex, 'Format peak_end harus HH:00').default('22:00'),
});

const tariffUpdateSchema = z
  .object({
    harga_reguler: z.number().int().positive().max(100_000_000).optional(),
    harga_peak: z.number().int().positive().max(100_000_000).optional(),
    peak_start: z.string().regex(startHourRegex, 'Format peak_start harus HH:00').optional(),
    peak_end: z.string().regex(endHourRegex, 'Format peak_end harus HH:00').optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, { message: 'Objek tariff tidak boleh kosong' });

const createFieldSchema = z
  .object({
    venue_id: z.string().uuid().optional(),
    venue: venueBodySchema.optional(),
    nama: z.string().trim().min(2).max(120),
    jenis: fieldTypeEnum,
    tariff: tariffSchema,
  })
  .refine((data) => Boolean(data.venue_id) !== Boolean(data.venue), {
    message: 'Isi salah satu: venue_id atau objek venue baru (tidak keduanya sekaligus)',
  });

const updateFieldSchema = z
  .object({
    nama: z.string().trim().min(2).max(120).optional(),
    jenis: fieldTypeEnum.optional(),
    is_active: z.boolean().optional(),
    jam_buka: z.string().regex(startHourRegex, 'Format jam_buka harus HH:00').optional(),
    jam_tutup: z.string().regex(endHourRegex, 'Format jam_tutup harus HH:00').optional(),
    tariff: tariffUpdateSchema.optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, { message: 'Minimal satu data harus diperbarui' });

const idParamSchema = z.object({
  id: z.string().uuid('ID harus berupa UUID yang valid'),
});

const ownerIdParamSchema = z.object({
  ownerId: z.string().uuid('ownerId harus berupa UUID yang valid'),
});

const listVenuesQuerySchema = z.object({
  kota: z.string().trim().max(80).optional(),
  owner_only: z.enum(['true', 'false']).optional(),
});

const listFieldsQuerySchema = z.object({
  jenis: fieldTypeEnum.optional(),
  kota: z.string().trim().max(80).optional(),
  venue_id: z.string().uuid().optional(),
  owner_id: z.string().uuid().optional(),
  include_inactive: z.enum(['true', 'false']).optional(),
});

export function createVenueRouter(controller) {
  const router = Router();

  router.get('/venues', validateRequest({ query: listVenuesQuerySchema }), controller.listVenues);
  router.post(
    '/venues',
    requireGatewayUser(['owner']),
    validateRequest({ body: venueBodySchema }),
    controller.createVenue
  );
  router.put(
    '/venues/:id',
    requireGatewayUser(['owner']),
    validateRequest({ params: idParamSchema, body: venueUpdateSchema }),
    controller.updateVenue
  );

  router.get('/fields', validateRequest({ query: listFieldsQuerySchema }), controller.listFields);
  router.get('/fields/:id', validateRequest({ params: idParamSchema }), controller.getFieldById);
  router.post(
    '/fields',
    requireGatewayUser(['owner']),
    validateRequest({ body: createFieldSchema }),
    controller.createField
  );
  router.put(
    '/fields/:id',
    requireGatewayUser(['owner']),
    validateRequest({ params: idParamSchema, body: updateFieldSchema }),
    controller.updateField
  );
  router.delete(
    '/fields/:id',
    requireGatewayUser(['owner']),
    validateRequest({ params: idParamSchema }),
    controller.deleteField
  );

  router.get(
    '/internal/owners/:ownerId/fields',
    validateRequest({ params: ownerIdParamSchema }),
    controller.listOwnerFieldsInternal
  );

  return router;
}

