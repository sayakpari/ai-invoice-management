'use strict';
/**
 * Email via SMTP (works with Brevo, Resend SMTP, SendGrid SMTP, Gmail app passwords, etc.).
 * When SMTP is not configured, send() reports { delivered:false, reason:'not_configured' } —
 * it never pretends an email was delivered.
 */
const nodemailer = require('nodemailer');
const env = require('../config/env');
const logger = require('../utils/logger');

let transporter;
function getTransport() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      // A blocked port (e.g. Render's free plan) must fail in seconds, not minutes.
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transporter;
}

async function send({ to, subject, text, html }) {
  if (!env.emailConfigured) {
    logger.info('Email not sent: SMTP not configured', { to, subject });
    return { delivered: false, reason: 'not_configured' };
  }
  const info = await getTransport().sendMail({ from: env.EMAIL_FROM, to, subject, text, html });
  return { delivered: true, messageId: info.messageId };
}

function isConfigured() {
  return env.emailConfigured;
}

module.exports = { send, isConfigured };
