import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadRootEnv } from '@booking-sport/shared';
import { createApp } from '../src/app.js';
import { createSmtpTransport } from '../src/services/notificationService.js';
import { escapeHtml, renderEmailTemplate } from '../src/services/emailTemplates.js';

loadRootEnv();

const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || 'test-internal-service-token-123456';

describe('notification-service', () => {
  it('escapes HTML injection / XSS payloads in email templates', () => {
    const rendered = renderEmailTemplate('booking_confirmed', {
      order_id: 'BOOK-20270110-ABCD1234',
      customer_name: '<script>alert("xss")</script> & Budi',
      venue_name: 'GOR "Elite" <img src=x onerror=alert(1)>',
      field_name: "Futsal 'A'",
      tanggal: '2027-01-10',
      jam_mulai: '19:00',
      jam_selesai: '21:00',
      total_amount: 300000,
      dp_amount: 150000,
    });

    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Budi');
    expect(escapeHtml(`'test'`)).toBe('&#39;test&#39;');
  });

  it('blocks unauthorized calls and rejects CRLF header injection', async () => {
    const mockTransport = {
      sendMail: async () => ({ messageId: 'mock-id' }),
    };
    const app = createApp({ transporter: mockTransport, serviceToken: SERVICE_TOKEN });

    const unauth = await request(app).post('/notifications/email').send({});
    expect(unauth.status).toBe(401);

    const crlf = await request(app)
      .post('/notifications/email')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        to: 'user@example.com',
        template: 'booking_confirmed',
        data: {
          order_id: 'BOOK-123\r\nBcc: attacker@evil.com',
          customer_name: 'Budi',
          venue_name: 'GOR A',
          field_name: 'Lap 1',
          tanggal: '2027-01-10',
          jam_mulai: '19:00',
          jam_selesai: '20:00',
          total_amount: 150000,
          dp_amount: 75000,
        },
      });
    expect(crlf.status).toBe(400);
  });

  it('delivers escaped e-ticket and expiration emails to local Docker Mailpit', async () => {
    const transporter = createSmtpTransport({
      SMTP_HOST: process.env.SMTP_HOST || '127.0.0.1',
      SMTP_PORT: Number(process.env.SMTP_PORT || 1025),
      SMTP_SECURE: false,
      SMTP_REQUIRE_TLS: false,
      SMTP_USER: '',
      SMTP_PASS: '',
    });

    const app = createApp({
      transporter,
      smtpFrom: process.env.SMTP_FROM || 'no-reply@bookingsport.local',
      serviceToken: SERVICE_TOKEN,
    });

    const uniqueOrder = `BOOK-TEST-${Date.now()}`;
    const res = await request(app)
      .post('/notifications/email')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        to: 'pelanggan.test@example.com',
        template: 'booking_confirmed',
        data: {
          order_id: uniqueOrder,
          customer_name: 'Budi <b>Test</b>',
          venue_name: 'GOR Merdeka',
          field_name: 'Futsal 1',
          tanggal: '2027-01-10',
          jam_mulai: '19:00',
          jam_selesai: '20:00',
          total_amount: 150000,
          dp_amount: 75000,
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.data.delivered).toBe(true);

    const mailpitPort = process.env.MAILPIT_UI_PORT || 8025;
    const searchRes = await fetch(
      `http://127.0.0.1:${mailpitPort}/api/v1/search?query=${encodeURIComponent(uniqueOrder)}`
    );
    expect(searchRes.ok).toBe(true);
    const searchJson = await searchRes.json();
    expect(searchJson.messages.length).toBeGreaterThanOrEqual(1);
    expect(searchJson.messages[0].Subject).toContain(uniqueOrder);

    // Clean up test message from Mailpit
    const ids = searchJson.messages.map((m) => m.ID);
    await fetch(`http://127.0.0.1:${mailpitPort}/api/v1/messages`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ IDs: ids }),
    });
  });

  it('escapes XSS in booking_expired template and maps SMTP failures cleanly to 503 without leaking secrets', async () => {
    const expiredRendered = renderEmailTemplate('booking_expired', {
      order_id: 'BOOK-EXP-01',
      customer_name: '<img src=x onerror=alert(1)>',
      venue_name: 'GOR <script>bad()</script>',
      field_name: 'Badminton 1',
      tanggal: '2027-01-10',
      jam_mulai: '10:00',
      jam_selesai: '11:00',
      total_amount: 100000,
      dp_amount: 50000,
    });
    expect(expiredRendered.html).not.toContain('<script>');
    expect(expiredRendered.html).not.toContain('<img src=x');

    const failingTransport = {
      sendMail: async () => {
        throw new Error('ECONNREFUSED secret-smtp.internal:587 auth=mySecretPass');
      },
    };
    const app = createApp({ transporter: failingTransport, serviceToken: SERVICE_TOKEN });
    const res = await request(app)
      .post('/notifications/email')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({
        to: 'user@example.com',
        template: 'booking_expired',
        data: {
          order_id: 'BOOK-EXP-01',
          customer_name: 'Budi',
          venue_name: 'GOR A',
          field_name: 'Lap 1',
          tanggal: '2027-01-10',
          jam_mulai: '10:00',
          jam_selesai: '11:00',
        },
      });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SMTP_DELIVERY_FAILED');
    expect(res.body.error.message).not.toContain('mySecretPass');
    expect(res.body.error.message).not.toContain('secret-smtp.internal');
  });
});

