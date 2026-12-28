import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { forbidden, unauthorized } from '@booking-sport/shared';

const TRUSTED_INTERNAL_HEADERS = [
  'x-user-id',
  'x-user-role',
  'x-user-email',
  'x-user-name',
  'x-service-token',
];

export function stripTrustedHeaders(req, _res, next) {
  for (const header of TRUSTED_INTERNAL_HEADERS) {
    delete req.headers[header];
  }
  req.auth = null;
  next();
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return 'MALFORMED';
  }
  return parts[1];
}

export function createJwtVerifier({ jwtPublicKey, jwtIssuer, jwtAudience }) {
  if (!jwtPublicKey || !jwtPublicKey.trim()) {
    throw new Error('api-gateway requires JWT RS256 public key');
  }

  function verifyToken(token) {
    try {
      const decoded = jwt.verify(token, jwtPublicKey, {
        algorithms: ['RS256'],
        issuer: jwtIssuer,
        audience: jwtAudience,
      });

      if (!decoded || typeof decoded !== 'object' || !decoded.sub || !decoded.role) {
        throw unauthorized('Token JWT tidak memuat klaim identitas yang valid.', 'INVALID_TOKEN');
      }

      return {
        id: String(decoded.sub),
        role: String(decoded.role),
        email: typeof decoded.email === 'string' ? decoded.email : undefined,
        nama: typeof decoded.nama === 'string' ? decoded.nama : undefined,
      };
    } catch (err) {
      if (err && err.name === 'TokenExpiredError') {
        throw unauthorized('Token JWT telah kedaluwarsa. Silakan login kembali.', 'TOKEN_EXPIRED');
      }
      throw unauthorized('Token JWT tidak valid.', 'INVALID_TOKEN');
    }
  }

  return {
    requireJwtAuth(req, _res, next) {
      const token = extractBearerToken(req);
      if (!token) {
        return next(unauthorized('Header Authorization Bearer token wajib disertakan.', 'MISSING_TOKEN'));
      }
      if (token === 'MALFORMED') {
        return next(unauthorized('Format Authorization harus Bearer <token>.', 'INVALID_TOKEN'));
      }
      try {
        req.auth = verifyToken(token);
        return next();
      } catch (err) {
        return next(err);
      }
    },

    optionalJwtAuth(req, _res, next) {
      const token = extractBearerToken(req);
      if (!token) {
        return next();
      }
      if (token === 'MALFORMED') {
        return next(unauthorized('Format Authorization harus Bearer <token>.', 'INVALID_TOKEN'));
      }
      try {
        req.auth = verifyToken(token);
        return next();
      } catch (err) {
        return next(err);
      }
    },
  };
}

export function requireRole(allowedRoles) {
  return (req, _res, next) => {
    if (!req.auth) {
      return next(unauthorized('Autentikasi diperlukan.', 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.auth.role)) {
      return next(forbidden('Role Anda tidak memiliki izin untuk mengakses endpoint ini.', 'INSUFFICIENT_ROLE'));
    }
    return next();
  };
}

export function createGatewayRateLimiter({
  windowMs = 60 * 1000,
  max = 120,
  message = 'Terlalu banyak permintaan dari IP Anda. Silakan coba lagi beberapa saat.',
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          requestId: req.requestId || null,
        },
      });
    },
  });
}

