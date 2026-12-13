/** Fine for a loan: whole days late (after the due date) times the daily rate, capped per loan. */
export function libraryFine(dueOn: Date, returnedOrToday: Date, perDayPaise: number, capPaise: number): number {
  const late = Math.round((returnedOrToday.getTime() - dueOn.getTime()) / 86_400_000);
  return late > 0 ? Math.min(late * perDayPaise, capPaise) : 0;
}

export function daysOverdue(dueOn: Date, today: Date): number {
  return Math.max(0, Math.round((today.getTime() - dueOn.getTime()) / 86_400_000));
}

/** Next accession number after the highest numeric one so far: "A00001", "A00002"… */
export function nextAccession(last: string | null | undefined, prefix = 'A'): string {
  const n = last ? Number.parseInt(last.replace(/^\D+/, ''), 10) : 0;
  return `${prefix}${String((Number.isFinite(n) ? n : 0) + 1).padStart(5, '0')}`;
}

/** A 10 or 13 digit ISBN with a valid check digit (hyphens and spaces ignored). */
export function isValidIsbn(raw: string): boolean {
  const s = raw.replace(/[-\s]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((acc, ch, i) => acc + (ch === 'X' ? 10 : Number(ch)) * (10 - i), 0);
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(s)) {
    const sum = [...s].reduce((acc, ch, i) => acc + Number(ch) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  return false;
}
