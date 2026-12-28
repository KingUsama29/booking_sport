import { Router } from 'express';
import { z } from 'zod';
import { validateRequest } from '@booking-sport/shared';

const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(1, 'Password wajib diisi').max(72),
});

export function createAuthRouter(controller) {
  const router = Router();
  router.post('/auth/login', validateRequest({ body: loginSchema }), controller.login);
  return router;
}

