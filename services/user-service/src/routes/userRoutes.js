import { Router } from 'express';
import { z } from 'zod';
import { requireGatewayUser, validateRequest } from '@booking-sport/shared';

const utf8Max72 = (val) => Buffer.byteLength(val, 'utf8') <= 72;

const registerSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  email: z.string().trim().email('Format email tidak valid').max(150),
  password: z
    .string()
    .min(8, 'Password minimal 8 karakter')
    .max(72)
    .refine(utf8Max72, 'Password maksimal 72 byte UTF-8'),
  role: z.enum(['customer', 'owner']).default('customer'),
});

const verifyCredentialsSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  password: z
    .string()
    .min(1, 'Password wajib diisi')
    .max(72)
    .refine(utf8Max72, 'Password maksimal 72 byte UTF-8'),
});

const idParamSchema = z.object({
  id: z.string().uuid('User ID harus berupa UUID yang valid'),
});

export function createUserRouter(controller) {
  const router = Router();

  router.post('/users', validateRequest({ body: registerSchema }), controller.register);
  router.get('/users/me', requireGatewayUser(), controller.me);

  router.post(
    '/internal/users/verify-credentials',
    validateRequest({ body: verifyCredentialsSchema }),
    controller.verifyCredentials
  );
  router.get(
    '/internal/users/:id',
    validateRequest({ params: idParamSchema }),
    controller.getByIdInternal
  );

  return router;
}

