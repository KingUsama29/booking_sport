import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { AppError, badRequest, forbidden, mapPostgresError, unauthorized } from './errors.js';

export function constantTimeEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  if (provided.length === 0 || expected.length === 0) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

export function createRequestIdMiddleware(logger) {
  return (req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const trimmed = typeof incoming === 'string' ? incoming.trim() : '';
    const requestId = SAFE_REQUEST_ID_REGEX.test(trimmed) ? trimmed : randomUUID();

    req.requestId = requestId;
    req.log = logger ? logger.child({ requestId }) : null;
    res.setHeader('X-Request-ID', requestId);

    const startHr = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.log) {
        const durationMs = Number(process.hrtime.bigint() - startHr) / 1e6;
        req.log.info(
          {
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs: Math.round(durationMs * 100) / 100,
          },
          'request completed'
        );
      }
    });

    next();
  };
}

export function requireServiceToken(expectedToken) {
  return (req, _res, next) => {
    if (!expectedToken || typeof expectedToken !== 'string' || expectedToken.trim().length === 0) {
      return next(
        new AppError(500, 'SERVER_MISCONFIGURED', 'Internal service authentication is not configured.')
      );
    }

    const headerToken = req.headers['x-service-token'];
    if (typeof headerToken !== 'string' || !constantTimeEqual(headerToken, expectedToken)) {
      return next(unauthorized('Token antarservice tidak valid atau tidak ditemukan.', 'INVALID_SERVICE_TOKEN'));
    }

    return next();
  };
}

export function requireGatewayUser(allowedRoles = []) {
  return (req, _res, next) => {
    const userId = req.headers['x-user-id'];
    const role = req.headers['x-user-role'];
    const email = req.headers['x-user-email'];
    const nama = req.headers['x-user-name'];

    if (typeof userId !== 'string' || !userId.trim() || typeof role !== 'string' || !role.trim()) {
      return next(unauthorized('Identitas pengguna tidak valid.', 'MISSING_USER_CONTEXT'));
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(role)) {
      return next(forbidden('Role Anda tidak diizinkan mengakses endpoint ini.', 'INSUFFICIENT_ROLE'));
    }

    let decodedName;
    if (typeof nama === 'string' && nama.trim()) {
      try {
        decodedName = decodeURIComponent(nama.trim());
      } catch {
        decodedName = nama.trim();
      }
    }

    req.user = {
      id: userId.trim(),
      role: role.trim(),
      email: typeof email === 'string' && email.trim() ? email.trim() : undefined,
      nama: decodedName,
    };

    return next();
  };
}

export function validateRequest(schemas = {}) {
  return (req, _res, next) => {
    const targets = ['params', 'query', 'body'];

    for (const target of targets) {
      const schema = schemas[target];
      if (!schema) continue;

      const result = schema.safeParse(req[target]);
      if (!result.success) {
        const details = result.error.issues.map((issue) => ({
          location: target,
          path: issue.path.join('.'),
          message: issue.message,
        }));
        return next(badRequest('Data permintaan tidak valid.', 'VALIDATION_ERROR', details));
      }
      req[target] = result.data;
    }

    return next();
  };
}

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function notFoundHandler(req, _res, next) {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`));
}

export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    const mappedPg = mapPostgresError(err);
    const activeErr = mappedPg || err;

    const isSyntaxJsonError =
      activeErr instanceof SyntaxError && activeErr.status === 400 && 'body' in activeErr;
    const isPayloadTooLarge =
      activeErr && (activeErr.type === 'entity.too.large' || activeErr.status === 413);

    const statusCode = isSyntaxJsonError
      ? 400
      : isPayloadTooLarge
        ? 413
        : activeErr instanceof AppError
          ? activeErr.statusCode
          : 500;

    const code = isSyntaxJsonError
      ? 'INVALID_JSON'
      : isPayloadTooLarge
        ? 'PAYLOAD_TOO_LARGE'
        : activeErr instanceof AppError
          ? activeErr.code
          : 'INTERNAL_SERVER_ERROR';

    const message = isSyntaxJsonError
      ? 'Format body JSON tidak valid.'
      : isPayloadTooLarge
        ? 'Ukuran payload melebihi batas yang diizinkan.'
        : activeErr instanceof AppError
          ? activeErr.message
          : 'Terjadi kesalahan internal pada server.';

    const log = req.log || logger;
    if (log) {
      if (statusCode >= 500) {
        log.error({ err: activeErr, statusCode, code }, 'unhandled server error');
      } else {
        log.warn({ statusCode, code, message }, 'client/domain error');
      }
    }

    const payload = {
      error: {
        code,
        message,
        requestId: req.requestId || null,
      },
    };

    if (activeErr instanceof AppError && activeErr.details) {
      payload.error.details = activeErr.details;
    }

    res.status(statusCode).json(payload);
  };
}

export function createHealthRouter({ serviceName, checkReady = null }) {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.status(200).json({ status: 'ok', service: serviceName });
  });

  router.get(
    '/readyz',
    asyncHandler(async (_req, res) => {
      if (typeof checkReady === 'function') {
        try {
          await checkReady();
        } catch (_err) {
          return res.status(503).json({ status: 'not_ready', service: serviceName });
        }
      }
      return res.status(200).json({ status: 'ready', service: serviceName });
    })
  );

  return router;
}

export function registerGracefulShutdown({ server, logger, serviceName, onClose = null, timeoutMs = 5000 }) {
  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    if (logger) {
      logger.info({ signal, service: serviceName }, 'shutting down service gracefully');
    }

    const forceTimer = setTimeout(() => {
      if (logger) {
        logger.error({ service: serviceName }, 'forced exit after graceful shutdown timeout');
      }
      process.exit(1);
    }, timeoutMs);
    forceTimer.unref();

    server.close(async () => {
      try {
        if (typeof onClose === 'function') {
          await onClose();
        }
        clearTimeout(forceTimer);
        process.exit(0);
      } catch (err) {
        if (logger) {
          logger.error({ err, service: serviceName }, 'error during graceful shutdown cleanup');
        }
        process.exit(1);
      }
    });

    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

