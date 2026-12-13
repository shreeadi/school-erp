import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { loadConfig, type NotificationsConfig } from '../../config/env.js';
import { shortText, type Channel } from './templates.js';

export interface OutboundMessage { title: string; body: string; url: string | null }
export interface SendResult { provider: string; messageId: string | null }

/** A send that should not be retried (bad number, rejected template…). */
export class PermanentSendError extends Error {}

const TIMEOUT_MS = 15_000;

/**
 * The providers behind each outbound channel. Drivers are chosen by
 * environment (EMAIL_DRIVER, SMS_DRIVER, WHATSAPP_DRIVER):
 *   log    write the message to the API log and treat it as sent (development)
 *   smtp   email through any SMTP server (SES, SendGrid, Gmail, Mailgun…)
 *   twilio SMS or WhatsApp through Twilio's Messages API
 *   meta   WhatsApp Cloud API (Meta), as a template message when WHATSAPP_TEMPLATE is set
 *   none   channel off
 * Every HTTP provider's base URL can be pointed at a stub for tests.
 */
@Injectable()
export class ChannelSenders {
  private readonly logger = new Logger('Notifications');
  private readonly cfg: NotificationsConfig = loadConfig().notifications;
  private mailer?: Transporter;

  driver(channel: Channel): string {
    return channel === 'EMAIL' ? this.cfg.email.driver : channel === 'SMS' ? this.cfg.sms.driver : this.cfg.whatsapp.driver;
  }

  available(channel: Channel): boolean {
    return this.driver(channel) !== 'none';
  }

  /** Absolute link for a path in the web app. */
  url(path: string | null | undefined): string | null {
    return path ? `${this.cfg.appUrl}${path.startsWith('/') ? '' : '/'}${path}` : null;
  }

  async send(channel: Channel, to: string, msg: OutboundMessage): Promise<SendResult> {
    const d = this.driver(channel);
    if (d === 'log') {
      this.logger.log(`[${channel} → ${to}] ${msg.title}: ${msg.body}${msg.url ? ` (${msg.url})` : ''}`);
      return { provider: 'log', messageId: null };
    }
    if (channel === 'EMAIL' && d === 'smtp') return this.email(to, msg);
    if (channel === 'SMS' && d === 'twilio') return this.twilio(to, shortText(msg.title, msg.body, msg.url), this.cfg.twilio.smsFrom);
    if (channel === 'WHATSAPP' && d === 'twilio') return this.twilio(`whatsapp:${to}`, shortText(msg.title, msg.body, msg.url, 1000), `whatsapp:${this.cfg.twilio.whatsappFrom.replace(/^whatsapp:/, '')}`);
    if (channel === 'WHATSAPP' && d === 'meta') return this.meta(to, msg);
    throw new PermanentSendError(`No ${channel.toLowerCase()} provider is configured`);
  }

  private async email(to: string, msg: OutboundMessage): Promise<SendResult> {
    const s = this.cfg.email.smtp;
    this.mailer ??= nodemailer.createTransport({
      host: s.host, port: s.port, secure: s.secure,
      auth: s.user ? { user: s.user, pass: s.password } : undefined,
      connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS,
    });
    const text = `${msg.body}${msg.url ? `\n\nOpen: ${msg.url}` : ''}\n`;
    const html = `<p>${escapeHtml(msg.body).replace(/\n/g, '<br>')}</p>${msg.url ? `<p><a href="${escapeHtml(msg.url)}">Open in School ERP</a></p>` : ''}`;
    try {
      const info = await this.mailer.sendMail({ from: this.cfg.email.from, to, subject: msg.title, text, html });
      return { provider: 'smtp', messageId: info.messageId ?? null };
    } catch (e) {
      const code = (e as { responseCode?: number }).responseCode;
      // 5xx from the server: the address or message was refused; retrying will not help.
      if (code && code >= 500 && code < 600) throw new PermanentSendError(`SMTP ${code}: ${(e as Error).message}`);
      throw e;
    }
  }

  private async twilio(to: string, body: string, from: string): Promise<SendResult> {
    const t = this.cfg.twilio;
    const res = await fetch(`${t.apiUrl}/2010-04-01/Accounts/${encodeURIComponent(t.accountSid)}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${t.accountSid}:${t.authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (!res.ok) {
      const err = `Twilio ${res.status}${json.code ? ` (${json.code})` : ''}: ${json.message ?? res.statusText}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentSendError(err);
      throw new Error(err);
    }
    return { provider: 'twilio', messageId: json.sid ?? null };
  }

  private async meta(to: string, msg: OutboundMessage): Promise<SendResult> {
    const w = this.cfg.whatsapp;
    const recipient = to.replace(/^\+/, '');
    // Business-initiated WhatsApp messages must use an approved template; free text works only inside a 24-hour customer window.
    const payload = w.template
      ? {
          messaging_product: 'whatsapp', to: recipient, type: 'template',
          template: { name: w.template, language: { code: w.templateLanguage }, components: [{ type: 'body', parameters: [{ type: 'text', text: msg.title }, { type: 'text', text: shortText('', msg.body, msg.url, 900).replace(/^: /, '') }] }] },
        }
      : { messaging_product: 'whatsapp', to: recipient, type: 'text', text: { preview_url: Boolean(msg.url), body: shortText(msg.title, msg.body, msg.url, 4000) } };
    const res = await fetch(`${w.apiUrl}/${encodeURIComponent(w.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${w.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
    if (!res.ok) {
      const err = `WhatsApp ${res.status}${json.error?.code ? ` (${json.error.code})` : ''}: ${json.error?.message ?? res.statusText}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentSendError(err);
      throw new Error(err);
    }
    return { provider: 'meta', messageId: json.messages?.[0]?.id ?? null };
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
