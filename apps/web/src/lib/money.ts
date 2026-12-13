/**
 * Money helpers. The API stores and returns whole paise (₹1 = 100 paise);
 * the screens show rupees with Indian digit grouping.
 */

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1250050 → "₹12,500.50"; whole rupees drop the decimals: 1250000 → "₹12,500". */
export function formatPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return '—';
  return (paise % 100 === 0 ? whole : withPaise).format(paise / 100);
}

/** Short form for tiles and charts: ₹4.2 L, ₹1.3 Cr, ₹950. */
export function formatPaiseShort(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return '—';
  const rupees = paise / 100;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)} Cr`;
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)} L`;
  if (abs >= 1e3) return `${sign}₹${trim(abs / 1e3)} K`;
  return `${sign}₹${Math.round(abs)}`;
}

function trim(n: number) {
  return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, '');
}

/**
 * Parses what someone typed in a rupee field into paise. Accepts "12500",
 * "12,500.5" or "₹ 12,500.50". Returns null for anything else, including
 * more than two decimals, negatives and zero.
 */
export function rupeesToPaise(input: string): number | null {
  const cleaned = input.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

/** Paise → the plain rupee string an input box starts with: 1250050 → "12500.50". */
export function paiseToRupeeInput(paise: number): string {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash', CHEQUE: 'Cheque', BANK_TRANSFER: 'Bank transfer', UPI: 'UPI', CARD: 'Card', ONLINE: 'Online (Razorpay)',
};

/** What a parent sees on an invoice, from its status and today's balance. */
export function invoiceState(inv: { status: string; balancePaise: number; overdue: boolean; paidPaise: number }): { label: string; tone: 'success' | 'danger' | 'muted' | 'default' } {
  if (inv.status === 'CANCELLED') return { label: 'Cancelled', tone: 'muted' };
  if (inv.balancePaise <= 0) return { label: 'Paid', tone: 'success' };
  if (inv.overdue) return { label: 'Overdue', tone: 'danger' };
  return { label: inv.paidPaise > 0 ? 'Part paid' : 'Due', tone: 'default' };
}
