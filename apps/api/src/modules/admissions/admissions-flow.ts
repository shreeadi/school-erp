import type { AdmissionStatus } from '../../generated/prisma/enums.js';

/** Where an application may move next. ADMITTED is reached only through the admit action, from OFFERED. */
export const NEXT: Record<AdmissionStatus, AdmissionStatus[]> = {
  ENQUIRY: ['APPLIED', 'REJECTED', 'WITHDRAWN'],
  APPLIED: ['INTERVIEW', 'OFFERED', 'REJECTED', 'WITHDRAWN'],
  INTERVIEW: ['INTERVIEW', 'OFFERED', 'REJECTED', 'WITHDRAWN'],
  OFFERED: ['WITHDRAWN', 'REJECTED'],
  ADMITTED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export const OPEN: AdmissionStatus[] = ['ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED'];

export function canMove(from: AdmissionStatus, to: AdmissionStatus): boolean {
  return NEXT[from].includes(to);
}

/** Age in whole years on a date (both midnight UTC). */
export function ageOn(dateOfBirth: Date, on: Date): number {
  let age = on.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const m = on.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < dateOfBirth.getUTCDate())) age--;
  return age;
}

/** "ADM-2026-0007": per school and calendar year. */
export function applicationNumber(year: number, seq: number): string {
  return `ADM-${year}-${String(seq).padStart(4, '0')}`;
}
