import { AppError, gatewayTimeout, serviceUnavailable } from './errors.js';

export function createServiceClient({ baseUrl, serviceToken = null, timeoutMs = 3000 }) {
  if (!baseUrl) {
    throw new Error('createServiceClient requires baseUrl');
  }
  const normalizedBase = baseUrl.replace(/\/+$/, '');

  async function request(path, options = {}) {
    const {
      method = 'GET',
      body = undefined,
      headers = {},
      requestId = null,
      timeoutMs: overrideTimeout = timeoutMs,
    } = options;

    const url = `${normalizedBase}${path.startsWith('/') ? path : `/${path}`}`;
    const finalHeaders = {
      Accept: 'application/json',
      ...headers,
    };

    if (serviceToken) {
      finalHeaders['X-Service-Token'] = serviceToken;
    }
    if (requestId) {
      finalHeaders['X-Request-ID'] = requestId;
    }
    if (body !== undefined && !finalHeaders['Content-Type']) {
      finalHeaders['Content-Type'] = 'application/json';
    }

    let response;
    try {
      response = await fetch(url, {
        method,
        headers: finalHeaders,
        body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
        signal: AbortSignal.timeout(overrideTimeout),
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw gatewayTimeout('Layanan internal melewati batas waktu respons. Silakan coba lagi.');
      }
      throw serviceUnavailable('Layanan internal sementara tidak dapat dijangkau.');
    }

    const rawText = await response.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = rawText;
      }
    }

    if (!response.ok) {
      const upstreamCode = data?.error?.code || 'UPSTREAM_ERROR';
      const upstreamMessage = data?.error?.message || `Upstream error (${response.status})`;
      const upstreamDetails = data?.error?.details || null;
      throw new AppError(response.status, upstreamCode, upstreamMessage, upstreamDetails);
    }

    return {
      status: response.status,
      data,
      headers: response.headers,
    };
  }

  return {
    request,
    get: (path, options) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
    put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
    patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
    delete: (path, options) => request(path, { ...options, method: 'DELETE' }),
  };
}

