import { badGateway, gatewayTimeout, serviceUnavailable } from '@booking-sport/shared';

export function createMidtransClient({
  serverKey,
  snapUrl = 'https://app.sandbox.midtrans.com/snap/v1/transactions',
  apiBaseUrl = 'https://api.sandbox.midtrans.com',
  timeoutMs = 5000,
  fetchImpl = fetch,
}) {
  if (!serverKey || typeof serverKey !== 'string' || !serverKey.trim()) {
    throw new Error('Midtrans client requires a non-empty MIDTRANS_SERVER_KEY');
  }

  const normalizedApiBase = apiBaseUrl.replace(/\/+$/, '');
  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;

  async function callMidtrans(url, options = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: authHeader,
          ...(options.headers || {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw gatewayTimeout('Koneksi ke Midtrans melewati batas waktu.', 'MIDTRANS_TIMEOUT');
      }
      throw serviceUnavailable('Midtrans sementara tidak dapat dijangkau.', 'MIDTRANS_UNAVAILABLE');
    }

    const rawText = await response.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { raw: rawText };
      }
    }

    return { status: response.status, ok: response.ok, data };
  }

  return {
    async createSnapTransaction({
      orderId,
      grossAmount,
      expiryMinutes = 15,
      customerName,
      customerEmail,
      itemName,
    }) {
      const payload = {
        transaction_details: {
          order_id: orderId,
          gross_amount: grossAmount,
        },
        expiry: {
          unit: 'minutes',
          duration: expiryMinutes,
        },
        page_expiry: {
          unit: 'minutes',
          duration: expiryMinutes,
        },
      };

      if (customerName || customerEmail) {
        payload.customer_details = {
          first_name: customerName || 'Pelanggan',
          email: customerEmail || undefined,
        };
      }

      if (itemName) {
        payload.item_details = [
          {
            id: orderId,
            price: grossAmount,
            quantity: 1,
            name: String(itemName).slice(0, 50),
          },
        ];
      }

      const res = await callMidtrans(snapUrl, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (!res.ok || !res.data?.token || !res.data?.redirect_url) {
        throw badGateway('Gagal membuat sesi pembayaran di Midtrans Snap.', 'MIDTRANS_SNAP_ERROR');
      }

      return {
        token: res.data.token,
        redirect_url: res.data.redirect_url,
      };
    },

    async getTransactionStatus(orderId) {
      const res = await callMidtrans(
        `${normalizedApiBase}/v2/${encodeURIComponent(orderId)}/status`,
        { method: 'GET' }
      );

      if (res.status === 404 || res.data?.status_code === '404') {
        return {
          notFound: true,
          status_code: '404',
          transaction_status: null,
          fraud_status: null,
          payment_type: null,
        };
      }

      if (!res.ok && res.status >= 500) {
        throw serviceUnavailable('Midtrans status API sedang bermasalah.', 'MIDTRANS_STATUS_UNAVAILABLE');
      }

      if (!res.ok) {
        throw badGateway('Gagal membaca status transaksi dari Midtrans.', 'MIDTRANS_STATUS_ERROR');
      }

      return {
        notFound: false,
        status_code: String(res.data?.status_code || ''),
        transaction_status: res.data?.transaction_status || null,
        fraud_status: res.data?.fraud_status || null,
        payment_type: res.data?.payment_type || null,
      };
    },

    async expireTransaction(orderId) {
      const res = await callMidtrans(
        `${normalizedApiBase}/v2/${encodeURIComponent(orderId)}/expire`,
        { method: 'POST' }
      );

      // 404 means customer never selected a payment method -> safe to treat as expired
      if (res.status === 404 || res.data?.status_code === '404') {
        return { expired: true, conflict412: false, status_code: '404' };
      }

      // 412 means Midtrans cannot modify transaction status (could already be expired OR settled!)
      // Caller MUST re-check status before assuming expiration.
      if (res.status === 412 || res.data?.status_code === '412') {
        return { expired: false, conflict412: true, status_code: '412' };
      }

      if (!res.ok) {
        throw serviceUnavailable('Gagal menutup transaksi kedaluwarsa di Midtrans.', 'MIDTRANS_EXPIRE_ERROR');
      }

      return {
        expired: true,
        conflict412: false,
        status_code: String(res.data?.status_code || '407'),
        transaction_status: res.data?.transaction_status || 'expire',
      };
    },
  };
}

