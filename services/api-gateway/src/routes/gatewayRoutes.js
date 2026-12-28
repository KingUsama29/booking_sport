import { Router } from 'express';
import { requireRole } from '../middlewares/security.js';

export function createGatewayRouter({
  services,
  forwardTo,
  jwtVerifier,
  loginLimiter,
}) {
  const router = Router();
  const { requireJwtAuth, optionalJwtAuth } = jwtVerifier;

  // ===========================================================================
  // 1. PUBLIC ENDPOINTS (No JWT required)
  // ===========================================================================
  router.post('/users', forwardTo(services.user, { timeoutMs: 5000 }));
  router.post('/auth/login', loginLimiter, forwardTo(services.auth, { timeoutMs: 5000 }));
  router.get('/katalog', forwardTo(services.katalog, { timeoutMs: 8000 }));

  // Midtrans webhook (authenticated by SHA-512 signature_key inside payment-service)
  router.post('/payments/webhook', forwardTo(services.payment, { timeoutMs: 8000 }));

  // Public reads for venues & fields (optional JWT so owners can query owner_only / include_inactive)
  router.get('/venues', optionalJwtAuth, forwardTo(services.venue, { timeoutMs: 5000 }));
  router.get('/fields', optionalJwtAuth, forwardTo(services.venue, { timeoutMs: 5000 }));
  router.get('/fields/:id', optionalJwtAuth, forwardTo(services.venue, { timeoutMs: 5000 }));

  // ===========================================================================
  // 2. AUTHENTICATED ENDPOINTS (Valid RS256 JWT: customer or owner)
  // ===========================================================================
  router.get('/users/me', requireJwtAuth, forwardTo(services.user, { timeoutMs: 5000 }));

  router.post(
    '/reservasi',
    requireJwtAuth,
    requireRole(['customer', 'owner']),
    forwardTo(services.booking, { timeoutMs: 10000 })
  );
  router.get(
    '/reservasi',
    requireJwtAuth,
    requireRole(['customer', 'owner']),
    forwardTo(services.booking, { timeoutMs: 5000 })
  );
  router.get(
    '/reservasi/:id',
    requireJwtAuth,
    requireRole(['customer', 'owner']),
    forwardTo(services.booking, { timeoutMs: 5000 })
  );

  router.get(
    '/payments/booking/:bookingId',
    requireJwtAuth,
    requireRole(['customer', 'owner']),
    forwardTo(services.payment, { timeoutMs: 5000 })
  );

  // ===========================================================================
  // 3. OWNER-ONLY ENDPOINTS (Valid RS256 JWT + role === 'owner')
  // ===========================================================================
  router.post('/venues', requireJwtAuth, requireRole(['owner']), forwardTo(services.venue, { timeoutMs: 5000 }));
  router.put('/venues/:id', requireJwtAuth, requireRole(['owner']), forwardTo(services.venue, { timeoutMs: 5000 }));

  router.post('/fields', requireJwtAuth, requireRole(['owner']), forwardTo(services.venue, { timeoutMs: 5000 }));
  router.put('/fields/:id', requireJwtAuth, requireRole(['owner']), forwardTo(services.venue, { timeoutMs: 5000 }));
  router.delete('/fields/:id', requireJwtAuth, requireRole(['owner']), forwardTo(services.venue, { timeoutMs: 5000 }));

  router.get('/laporan', requireJwtAuth, requireRole(['owner']), forwardTo(services.laporan, { timeoutMs: 8000 }));

  // Internal services (/pricing/*, /notifications/*, /internal/*) are intentionally NOT mounted here!
  return router;
}

