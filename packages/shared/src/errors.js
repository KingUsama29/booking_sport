export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details = null) =>
  new AppError(400, code, message, details);

export const unauthorized = (message = 'Autentikasi diperlukan.', code = 'UNAUTHORIZED') =>
  new AppError(401, code, message);

export const forbidden = (message = 'Anda tidak memiliki akses ke resource ini.', code = 'FORBIDDEN') =>
  new AppError(403, code, message);

export const notFound = (message = 'Data tidak ditemukan.', code = 'NOT_FOUND') =>
  new AppError(404, code, message);

export const conflict = (message, code = 'CONFLICT', details = null) =>
  new AppError(409, code, message, details);

export const badGateway = (message = 'Layanan upstream bermasalah.', code = 'BAD_GATEWAY') =>
  new AppError(502, code, message);

export const serviceUnavailable = (
  message = 'Layanan sementara tidak tersedia.',
  code = 'SERVICE_UNAVAILABLE'
) => new AppError(503, code, message);

export const gatewayTimeout = (message = 'Batas waktu panggilan layanan terlewati.', code = 'UPSTREAM_TIMEOUT') =>
  new AppError(504, code, message);

export function mapPostgresError(err) {
  if (!err || typeof err.code !== 'string') {
    return null;
  }

  switch (err.code) {
    case '23P01':
      return conflict(
        'Slot waktu lapangan yang dipilih sudah dipesan atau sedang menunggu pembayaran.',
        'SLOT_CONFLICT'
      );
    case '23505':
      return conflict('Data duplikat sudah terdaftar.', 'DUPLICATE_RESOURCE');
    case '22P02':
      return badRequest('Format input atau ID tidak valid.', 'INVALID_INPUT');
    case '23503':
      return badRequest('Referensi data terkait tidak ditemukan.', 'INVALID_REFERENCE');
    case '23514':
      return badRequest('Data melanggar aturan validasi sistem.', 'CONSTRAINT_VIOLATION');
    default:
      return null;
  }
}

