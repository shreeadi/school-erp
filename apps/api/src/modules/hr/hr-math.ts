import { addDays, isoWeekday } from '../../common/dates.js';

/** Working days (by ISO weekday) from `from` to `to`, both included. */
export function workingDaysBetween(from: Date, to: Date, workingDays: number[]): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (workingDays.includes(isoWeekday(d))) n++;
  return n;
}

/** Days a leave application counts against the allowance: working days in the range, or 0.5 for a half day. */
export function leaveDays(from: Date, to: Date, halfDay: boolean, workingDays: number[]): number {
  const n = workingDaysBetween(from, to, workingDays);
  return halfDay ? (n > 0 ? 0.5 : 0) : n;
}

export interface Allowance { annualDays: number | null; approved: number; pending: number }

/** What is left of a yearly allowance once approved and pending leave is counted. `null` means unlimited. */
export function remaining(a: Allowance): number | null {
  return a.annualDays === null ? null : Math.max(0, a.annualDays - a.approved - a.pending);
}
