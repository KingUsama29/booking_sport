import { loadRootEnv } from '../packages/shared/src/env.js';
import { createMidtransClient } from '../services/payment-service/src/services/midtransClient.js';

loadRootEnv();

async function main() {
  const key = process.env.MIDTRANS_SERVER_KEY || '';
  if (!key || key.includes('REPLACE_WITH_YOUR_SANDBOX_KEY')) {
    console.log('[SKIP] MIDTRANS_SERVER_KEY di .env masih berupa placeholder. Isi key Sandbox asli di .env untuk uji live Midtrans.');
    process.exit(0);
  }

  const client = createMidtransClient({
    serverKey: key,
    snapUrl: process.env.MIDTRANS_SNAP_URL,
    apiBaseUrl: process.env.MIDTRANS_API_BASE_URL,
    timeoutMs: 8000,
  });

  const orderId = `BOOK-PING-${Date.now()}`;
  const snap = await client.createSnapTransaction({
    orderId,
    grossAmount: 75000,
    expiryMinutes: 15,
    customerName: 'Uji Live Sandbox',
    customerEmail: 'sandbox.ping@example.com',
    itemName: 'DP 50% Uji Koneksi Midtrans',
  });

  // Also test GET /v2/{order_id}/status (expected 404 before customer opens redirect_url)
  const status = await client.getTransactionStatus(orderId);

  console.log('[PASS] Live Midtrans Sandbox Snap API accepted your MIDTRANS_SERVER_KEY!');
  console.log(`  - order_id     : ${orderId}`);
  console.log(`  - redirect_url : ${snap.redirect_url}`);
  console.log(`  - pre-pay status check: notFound=${status.notFound} (status_code=${status.status_code})`);
}

main().catch((err) => {
  console.error('[MIDTRANS LIVE FAIL]', err.code || '', err.message);
  process.exit(1);
});

