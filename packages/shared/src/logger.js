import pino from 'pino';

export function createLogger(serviceName, level = process.env.LOG_LEVEL || 'info') {
  return pino({
    level: process.env.NODE_ENV === 'test' ? 'silent' : level,
    base: { service: serviceName },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-service-token"]',
        'headers.authorization',
        'headers["x-service-token"]',
        '*.password',
        '*.password_hash',
        '*.server_key',
        '*.midtransServerKey',
        '*.privateKey',
        '*.token',
      ],
      censor: '[REDACTED]',
    },
  });
}

