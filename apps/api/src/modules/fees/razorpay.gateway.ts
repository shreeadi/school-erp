import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { loadConfig, type RazorpayConfig } from '../../config/env.js';

export interface GatewayOrder { id: string; amount: number; currency: string; receipt?: string; status: string }
export interface GatewayRefund { id: string; amount: number; status: string }

/** HMAC-SHA256 hex digest, compared in constant time. */
export function hmacHexMatches(secret: string, message: string | Buffer, signature: string): boolean {
  if (!secret || !signature || !/^[0-9a-f]+$/i.test(signature)) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(message).digest('hex'), 'hex');
  const given = Buffer.from(signature, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Razorpay over its REST API (no SDK): orders, refunds and the two signature
 * checks. Checkout's handler returns `razorpay_signature` =
 * HMAC_SHA256(order_id + "|" + payment_id, key_secret); webhooks carry
 * `X-Razorpay-Signature` = HMAC_SHA256(raw body, webhook_secret). Both hex.
 * Use test keys (rzp_test_…) until the school's account is live.
 */
@Injectable()
export class RazorpayGateway {
  private get cfg(): RazorpayConfig { return loadConfig().razorpay; }

  get enabled() { return Boolean(this.cfg.keyId && this.cfg.keySecret); }
  get keyId() { return this.cfg.keyId; }
  get testMode() { return this.cfg.keyId.startsWith('rzp_test_'); }
  get webhooksEnabled() { return Boolean(this.cfg.webhookSecret); }

  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    return hmacHexMatches(this.cfg.keySecret, `${orderId}|${paymentId}`, signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    return hmacHexMatches(this.cfg.webhookSecret, rawBody, signature ?? '');
  }

  createOrder(input: { amountPaise: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<GatewayOrder> {
    return this.call<GatewayOrder>('/v1/orders', { amount: input.amountPaise, currency: input.currency, receipt: input.receipt.slice(0, 40), notes: input.notes });
  }

  refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<GatewayRefund> {
    return this.call<GatewayRefund>(`/v1/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, notes });
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    if (!this.enabled) throw new ServiceUnavailableException('Online payments are not set up for this school');
    const auth = Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString('base64');
    const res = await fetch(`${this.cfg.apiUrl}${path}`, {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res) throw new BadGatewayException('Could not reach the payment gateway. Please try again.');
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
    if (!res.ok) throw new BadGatewayException(`Payment gateway refused the request${json.error?.description ? `: ${json.error.description}` : ''}`);
    return json;
  }
}
