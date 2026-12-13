'use client';

import { api } from '@/lib/api';

/** What POST /fees/invoices/:id/checkout returns. */
export interface CheckoutOrder {
  keyId: string; testMode: boolean; orderId: string; amountPaise: number; currency: string; name: string; description: string;
  prefill: { name?: string; email?: string; contact?: string }; notes: Record<string, string>;
}

interface RazorpayResponse { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }
interface RazorpayInstance { open(): void; on(event: 'payment.failed', cb: (r: { error?: { description?: string } }) => void): void }
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';
let loading: Promise<RazorpayCtor> | null = null;

function loadCheckout(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  loading ??= new Promise<RazorpayCtor>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = SCRIPT;
    el.async = true;
    el.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error('Razorpay Checkout did not load')));
    el.onerror = () => { loading = null; reject(new Error('Could not reach Razorpay. Check your connection and try again.')); };
    document.body.appendChild(el);
  });
  return loading;
}

export type PayOutcome =
  | { kind: 'paid'; paymentId: string; receiptNumber: string | null }
  | { kind: 'dismissed' }
  | { kind: 'failed'; message: string };

/**
 * Pays an invoice's balance through Razorpay Checkout: the API creates the
 * order, Checkout collects the money, and the API checks the signature and
 * issues the receipt. The webhook also confirms the payment if the browser
 * closes before the last step.
 */
export async function payInvoice(invoiceId: string): Promise<PayOutcome> {
  const order = await api<CheckoutOrder>(`/fees/invoices/${invoiceId}/checkout`, { method: 'POST' });
  const Razorpay = await loadCheckout();
  return new Promise<PayOutcome>((resolve) => {
    let failure: string | null = null;
    const rzp = new Razorpay({
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency,
      name: order.name,
      description: order.description,
      order_id: order.orderId,
      prefill: order.prefill,
      notes: order.notes,
      theme: { color: '#4f46e5' },
      handler: async (r: RazorpayResponse) => {
        try {
          const done = await api<{ payment: { id: string; receiptNumber: string | null } }>('/fees/payments/verify', {
            method: 'POST', json: { razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id, razorpaySignature: r.razorpay_signature },
          });
          resolve({ kind: 'paid', paymentId: done.payment.id, receiptNumber: done.payment.receiptNumber });
        } catch (e) {
          resolve({ kind: 'failed', message: (e as Error).message });
        }
      },
      modal: { ondismiss: () => resolve(failure ? { kind: 'failed', message: failure } : { kind: 'dismissed' }) },
    });
    rzp.on('payment.failed', (r) => { failure = r.error?.description ?? 'The payment failed. No money was taken.'; });
    rzp.open();
  });
}
