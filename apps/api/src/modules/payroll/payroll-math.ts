/**
 * Pure payroll arithmetic: working days, loss of pay and the payslip lines.
 * Money is whole paise; days are counted in halves. No I/O, so every rule is
 * unit-tested directly.
 */
import { addDays, isoDate, isoWeekday } from '../../common/dates.js';

export interface MonthRange { start: Date; end: Date }

/** First and last day of a YYYY-MM month (midnight UTC, like every date-only column). */
export function monthRange(month: string): MonthRange {
  const [y, m] = month.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 0)) };
}

/** The school's working days in a month (settings.workingDays, ISO weekdays). */
export function workingDates(month: string, workingDays: number[]): Date[] {
  const { start, end } = monthRange(month);
  const out: Date[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (workingDays.includes(isoWeekday(d))) out.push(d);
  return out;
}

export interface LopInput {
  workingDates: Date[];
  /** Days before this are not paid (joined mid-month). */
  joiningDate?: Date | null;
  attendance: { date: Date; status: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'ON_LEAVE' }[];
  /** Approved leave of unpaid types. */
  unpaidLeave: { fromDate: Date; toDate: Date; halfDay: boolean }[];
}

export interface Lop {
  workingDays: number;
  paidDays: number;
  lopDays: number;
  detail: { absent: number; halfDays: number; unpaidLeave: number; beforeJoining: number };
}

/**
 * Loss of pay for a month. Each working day loses at most one day:
 * before joining → 1; unpaid leave → 1 (½ for a half day); marked absent → 1;
 * half day → ½. Unmarked days and paid leave are paid. When a day has two
 * reasons the larger loss counts once.
 */
export function lossOfPay(i: LopInput): Lop {
  const loss = new Map<string, { amount: number; reason: keyof Lop['detail'] }>();
  const working = new Set(i.workingDates.map(isoDate));
  const put = (day: string, amount: number, reason: keyof Lop['detail']) => {
    if (!working.has(day)) return;
    const cur = loss.get(day);
    if (!cur || amount > cur.amount) loss.set(day, { amount, reason });
  };
  for (const d of i.workingDates) if (i.joiningDate && d < i.joiningDate) put(isoDate(d), 1, 'beforeJoining');
  for (const l of i.unpaidLeave) {
    for (let d = l.fromDate; d <= l.toDate; d = addDays(d, 1)) put(isoDate(d), l.halfDay ? 0.5 : 1, 'unpaidLeave');
  }
  for (const a of i.attendance) {
    if (a.status === 'ABSENT') put(isoDate(a.date), 1, 'absent');
    else if (a.status === 'HALF_DAY') put(isoDate(a.date), 0.5, 'halfDays');
  }
  const detail = { absent: 0, halfDays: 0, unpaidLeave: 0, beforeJoining: 0 };
  let lop = 0;
  for (const { amount, reason } of loss.values()) { lop += amount; detail[reason] += amount; }
  const workingDays = i.workingDates.length;
  return { workingDays, lopDays: lop, paidDays: Math.max(0, workingDays - lop), detail };
}

export interface SalaryLine { kind: 'EARNING' | 'DEDUCTION'; name: string; amountPaise: number | null; percentOfBasic: number | null }
export interface PayLine { kind: 'EARNING' | 'DEDUCTION'; name: string; amountPaise: number; manual?: boolean; loanIds?: string[] }

export interface PayInput {
  basicPaise: number;
  lines: SalaryLine[];
  workingDays: number;
  paidDays: number;
  /** Extra lines for this month only: manual adjustments, library fines. */
  extra?: PayLine[];
}

export interface Pay { lines: PayLine[]; grossPaise: number; deductionsPaise: number; netPaise: number }

/**
 * A month's pay. Basic and fixed earnings are paid for paid days only
 * (basic × paid ÷ working days). Percentage lines are a percentage of the basic
 * actually earned (so PF follows loss of pay). Fixed deductions (professional
 * tax, TDS, loan recovery) are not prorated. Net pay never goes below zero:
 * total deductions are capped at gross.
 */
export function computePay(p: PayInput): Pay {
  const factor = p.workingDays > 0 ? Math.min(1, Math.max(0, p.paidDays / p.workingDays)) : 1;
  const basic = Math.round(p.basicPaise * factor);
  const out: PayLine[] = [{ kind: 'EARNING', name: 'Basic', amountPaise: basic }];
  for (const l of p.lines) {
    const amount = l.percentOfBasic !== null
      ? Math.round((basic * l.percentOfBasic) / 100)
      : l.kind === 'EARNING' ? Math.round((l.amountPaise ?? 0) * factor) : (l.amountPaise ?? 0);
    out.push({ kind: l.kind, name: l.name, amountPaise: amount });
  }
  for (const e of p.extra ?? []) out.push({ ...e });
  const gross = out.filter((l) => l.kind === 'EARNING').reduce((n, l) => n + l.amountPaise, 0);
  // Net pay never goes below zero; anything beyond gross is not recovered this month.
  const deductions = Math.min(gross, out.filter((l) => l.kind === 'DEDUCTION').reduce((n, l) => n + l.amountPaise, 0));
  return { lines: out.filter((l) => l.amountPaise > 0 || l.name === 'Basic'), grossPaise: gross, deductionsPaise: deductions, netPaise: gross - deductions };
}

/** "2026-12" → "December 2026". */
export function monthLabel(month: string, locale = 'en-IN'): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(monthRange(month).start);
}
