/**
 * Rules that flag students who may need attention, from three records the
 * school already keeps: attendance, exam marks and homework. Plain, explainable
 * rules (no model), so a teacher can see exactly why a student is listed.
 */

export interface ExamResult { examId: string; name: string; startDate: string; percent: number | null; failedPapers: number; papers: number }

export interface StudentFacts {
  studentId: string;
  name: string;
  rollNumber: number | null;
  attendance: { recentPercent: number | null; recentDays: number; yearPercent: number | null; yearDays: number };
  /** Oldest first. */
  exams: ExamResult[];
  homework: { due: number; submitted: number; late: number };
}

export type FlagCode = 'ATTENDANCE' | 'LOW_MARKS' | 'FAILED_PAPERS' | 'DECLINING' | 'HOMEWORK';
export interface Flag { code: FlagCode; weight: number; detail: string }
export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface InsightRules {
  attendanceShortagePercent: number;
  lowMarksPercent: number;
  declineDrop: number;
  homeworkMinRate: number;
  homeworkMinDue: number;
}

export const DEFAULT_RULES: Omit<InsightRules, 'attendanceShortagePercent'> = { lowMarksPercent: 40, declineDrop: 10, homeworkMinRate: 60, homeworkMinDue: 3 };

const round1 = (n: number) => Math.round(n * 10) / 10;

export function assess(f: StudentFacts, rules: InsightRules): { flags: Flag[]; score: number; level: RiskLevel } {
  const flags: Flag[] = [];
  // Recent attendance once there are enough days to judge, else the year so far.
  const att = f.attendance.recentDays >= 5 ? { p: f.attendance.recentPercent, label: 'in the last 30 days' } : { p: f.attendance.yearPercent, label: 'this year' };
  if (att.p !== null && att.p < rules.attendanceShortagePercent) {
    flags.push({ code: 'ATTENDANCE', weight: att.p < rules.attendanceShortagePercent - 15 ? 3 : 2, detail: `Attendance ${att.p}% ${att.label} (below ${rules.attendanceShortagePercent}%)` });
  }
  const scored = f.exams.filter((e) => e.percent !== null);
  const latest = scored[scored.length - 1];
  const previous = scored[scored.length - 2];
  if (latest && latest.percent! < rules.lowMarksPercent) {
    flags.push({ code: 'LOW_MARKS', weight: 2, detail: `${latest.percent}% overall in ${latest.name}` });
  } else if (latest && latest.failedPapers > 0) {
    flags.push({ code: 'FAILED_PAPERS', weight: 1, detail: `Below the pass mark in ${latest.failedPapers} of ${latest.papers} subject${latest.papers === 1 ? '' : 's'} in ${latest.name}` });
  }
  if (latest && previous && latest.percent! - previous.percent! <= -rules.declineDrop) {
    flags.push({ code: 'DECLINING', weight: 1, detail: `Down ${round1(previous.percent! - latest.percent!)} points from ${previous.name} (${previous.percent}% → ${latest.percent}%)` });
  }
  if (f.homework.due >= rules.homeworkMinDue) {
    const rate = round1((f.homework.submitted / f.homework.due) * 100);
    if (rate < rules.homeworkMinRate) {
      flags.push({ code: 'HOMEWORK', weight: 1, detail: `Handed in ${f.homework.submitted} of ${f.homework.due} homework tasks (${rate}%)` });
    }
  }
  const score = flags.reduce((s, x) => s + x.weight, 0);
  return { flags, score, level: score >= 3 ? 'HIGH' : score >= 1 ? 'MEDIUM' : 'LOW' };
}

export function mean(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

export interface ClassFacts {
  className: string;
  students: number;
  averageAttendance: number | null;
  latestExam: { name: string; averagePercent: number | null; subjects: { subject: string; averagePercent: number | null }[] } | null;
  homeworkCompletion: number | null;
  flagged: { high: number; medium: number };
}

/** Plain-English highlights from the figures, shown even when no language model is configured. */
export function classHighlights(c: ClassFacts, rules: InsightRules): string[] {
  const out: string[] = [];
  if (c.flagged.high + c.flagged.medium === 0) out.push('No student is flagged by the attendance, marks or homework rules.');
  else if (!c.flagged.high) out.push(`${c.flagged.medium} student${c.flagged.medium === 1 ? ' has' : 's have'} one concern each; nobody needs urgent attention.`);
  else out.push(`${c.flagged.high} ${c.flagged.high === 1 ? 'student needs' : 'students need'} attention first${c.flagged.medium ? ` and ${c.flagged.medium} more ${c.flagged.medium === 1 ? 'has' : 'have'} one concern` : ''}.`);
  if (c.averageAttendance !== null) {
    out.push(c.averageAttendance < rules.attendanceShortagePercent
      ? `Class attendance is ${c.averageAttendance}%, below the school's ${rules.attendanceShortagePercent}% mark.`
      : `Class attendance is ${c.averageAttendance}%.`);
  }
  if (c.latestExam?.averagePercent != null) {
    const subjects = c.latestExam.subjects.filter((s) => s.averagePercent !== null).sort((x, y) => x.averagePercent! - y.averagePercent!);
    const weakest = subjects[0];
    out.push(`The class averaged ${c.latestExam.averagePercent}% in ${c.latestExam.name}${weakest && subjects.length > 1 ? `; the lowest subject was ${weakest.subject} at ${weakest.averagePercent}%` : ''}.`);
  }
  if (c.homeworkCompletion !== null) out.push(`${c.homeworkCompletion}% of homework due so far was handed in.`);
  return out;
}
