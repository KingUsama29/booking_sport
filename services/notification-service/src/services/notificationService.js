import nodemailer from 'nodemailer';
import { serviceUnavailable } from '@booking-sport/shared';
import { renderEmailTemplate } from './emailTemplates.js';

export function createSmtpTransport(env) {
  const options = {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: env.SMTP_REQUIRE_TLS,
    connectionTimeout: 3000,
    greetingTimeout: 3000,
    socketTimeout: 5000,
  };

  if (env.SMTP_USER && env.SMTP_PASS) {
    options.auth = {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    };
  }

  return nodemailer.createTransport(options);
}

export function createNotificationService({ transporter, smtpFrom }) {
  return {
    async sendEmail({ to, template, data }) {
      const rendered = renderEmailTemplate(template, data);

      try {
        const info = await transporter.sendMail({
          from: smtpFrom,
          to,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        });

        return {
          delivered: true,
          message_id: info.messageId || null,
          template,
          to,
        };
      } catch (_err) {
        throw serviceUnavailable('Gagal mengirim email melalui server SMTP.', 'SMTP_DELIVERY_FAILED');
      }
    },
  };
}

