/**
 * Pure fee arithmetic. Everything is whole paise (integers), so totals never
 * drift by a fraction of a rupee. Kept free of I/O so it can be unit-tested
 * exhaustively.
 */
import { addDays } from '../../common/dates.js';

export interface ConcessionRule {
  feeHeadId: string | null; // null = every head
  type: 'PERCENT' | 'AMOUNT';
  value: number; // PERCENT: 1-100; AMOUNT: paise
}

export interface BillLine { feeHeadId: string; amountPaise: number }

/**
 * Discount on each line of one invoice. Percent concessions apply first, then
 * fixed amounts, to the lines they match; a line is never discounted below zero.
 * Fixed amounts spread over matching lines in order. Percent discounts round
 * down to the paisa, in the family's favour never by more than one paisa a line.
 */
export function applyConcessions(lines: BillLine[], concessions: ConcessionRule[]): number[] {
  const discount = lines.map(() => 0);
  const matches = (c: ConcessionRule, l: BillLine) => c.feeHeadId === null || c.feeHeadId === l.feeHeadId;
  for (const c of concessions.filter((x) => x.type === 'PERCENT')) {
    lines.forEach((l, i) => {
      if (!matches(c, l)) return;
      const off = Math.floor((l.amountPaise * Math.min(100, Math.max(0, c.value))) / 100);
      discount[i] = Math.min(l.amountPaise, discount[i] + off);
    });
  }
  for (const c of concessions.filter((x) => x.type === 'AMOUNT')) {
    let left = Math.max(0, c.value);
    lines.forEach((l, i) => {
      if (!left || !matches(c, l)) return;
      const room = l.amountPaise - discount[i];
      const off = Math.min(room, left);
      discount[i] += off;
      left -= off;
    });
  }
  return discount;
}

export interface InvoiceMoney {
  dueDate: Date;
  netPaise: number;
  paidPaise: number;
  status: 'DUE' | 'PARTIAL' | 'PAID' | 'CANCELLED';
  lateFeeRulePaise: number;
  lateFeeGraceDays: number;
  lateFeeChargedPaise: number;
  lateFeeWaived: boolean;
}

/** Late fee owed on an invoice today: locked in once charged, flat once past the grace period, nothing if waived. */
export function lateFeeDue(inv: InvoiceMoney, today: Date): number {
  if (inv.lateFeeWaived || inv.status === 'CANCELLED') return 0;
  if (inv.lateFeeChargedPaise > 0) return inv.lateFeeChargedPaise;
  if (inv.status === 'PAID') return 0;
  if (inv.lateFeeRulePaise > 0 && today > addDays(inv.dueDate, inv.lateFeeGraceDays)) return inv.lateFeeRulePaise;
  return 0;
}

/** Amount still to pay today, including any late fee. Never negative. */
export function balanceDue(inv: InvoiceMoney, today: Date): number {
  if (inv.status === 'CANCELLED') return 0;
  return Math.max(0, inv.netPaise + lateFeeDue(inv, today) - inv.paidPaise);
}

/** Status after payments change: PAID once everything owed (with late fee) is covered. */
export function statusFor(netPaise: number, lateFeePaise: number, paidPaise: number): 'DUE' | 'PARTIAL' | 'PAID' {
  if (paidPaise >= netPaise + lateFeePaise) return 'PAID';
  return paidPaise > 0 ? 'PARTIAL' : 'DUE';
}

/** Days past the due date (0 when not overdue or nothing is owed). */
export function daysOverdue(inv: InvoiceMoney, today: Date): number {
  if (balanceDue(inv, today) === 0) return 0;
  const d = Math.round((today.getTime() - inv.dueDate.getTime()) / 86_400_000);
  return Math.max(0, d);
}

/** RCPT/<year label>/<6-digit number>, e.g. RCPT/2026-27/000042. */
export function receiptNumber(yearName: string, n: number): string {
  const label = yearName.replace(/[^A-Za-z0-9-]/g, '').slice(0, 12) || 'YEAR';
  return `RCPT/${label}/${String(n).padStart(6, '0')}`;
}

/** ₹1,23,456.78 style, for receipts and messages. */
export function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(paise / 100);
}
