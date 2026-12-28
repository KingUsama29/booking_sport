import { asyncHandler, gatewayTimeout, serviceUnavailable } from '@booking-sport/shared';

export function createProxyForwarder({ serviceToken }) {
  if (!serviceToken || !serviceToken.trim()) {
    throw new Error('api-gateway proxy forwarder requires INTERNAL_SERVICE_TOKEN');
  }

  return function forwardTo(targetBaseUrl, { timeoutMs = 6000 } = {}) {
    const normalizedBase = targetBaseUrl.replace(/\/+$/, '');
    const expectedOrigin = new URL(normalizedBase).origin;

    return asyncHandler(async (req, res) => {
      const targetUrl = `${normalizedBase}${req.originalUrl}`;
      if (new URL(targetUrl).origin !== expectedOrigin) {
        throw serviceUnavailable('Permintaan proxy tidak valid.', 'INVALID_PROXY_TARGET');
      }

      const headers = {
        Accept: 'application/json',
        'X-Service-Token': serviceToken,
        'X-Request-ID': req.requestId,
      };

      // Inject verified identity headers ONLY from gateway's RS256 verification
      // Encode nama to keep HTTP headers ByteString-safe for non-ASCII names
      if (req.auth) {
        headers['x-user-id'] = req.auth.id;
        headers['x-user-role'] = req.auth.role;
        if (req.auth.email) headers['x-user-email'] = req.auth.email;
        if (req.auth.nama) headers['x-user-name'] = encodeURIComponent(req.auth.nama);
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase()) && req.body !== undefined;
      if (hasBody) {
        headers['Content-Type'] = 'application/json';
      }

      let upstream;
      try {
        upstream = await fetch(targetUrl, {
          method: req.method,
          headers,
          body: hasBody ? JSON.stringify(req.body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
          throw gatewayTimeout('Layanan backend melewati batas waktu respons.');
        }
        throw serviceUnavailable('Layanan backend sementara tidak dapat dijangkau.');
      }

      const rawText = await upstream.text();
      const contentType = upstream.headers.get('content-type') || 'application/json';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);

      if (!rawText) {
        return res.end();
      }
      return res.send(rawText);
    });
  };
}
