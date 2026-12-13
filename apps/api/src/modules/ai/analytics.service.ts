import { Injectable } from '@nestjs/common';
import { addDays, isoDate } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { InsightsService } from './insights.service.js';

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? round1((a / b) * 100) : null);

export interface SchoolAnalytics {
  generatedFor: string;
  academicYear: string | null;
  students: { active: number };
  attendance: {
    weekly: { weekStart: string; percent: number | null }[];
    last30Days: number | null;
    byClass: { sectionId: string; className: string; percent: number | null }[];
    threshold: number;
  };
  results: { exam: string; averagePercent: number | null; passRate: number | null; byClass: { className: string; averagePercent: number | null }[]; bySubject: { subject: string; averagePercent: number | null }[] } | null;
  studentsNeedingAttention: { high: number; medium: number; topClasses: { sectionId: string; className: string; high: number; medium: number }[] } | null;
  fees: { billedPaise: number; collectedPaise: number; collectionRate: number | null; overdueInvoices: number; overduePaise: number } | null;
  admissions: { byStatus: Record<string, number> } | null;
  library: { onLoan: number; overdue: number } | null;
  staff: { pendingLeave: number; markedToday: number; presentToday: number } | null;
}

/**
 * Management analytics, computed from live records. Each block appears only
 * when the user may already see that area (fees, admissions, library, HR), so
 * analytics never widens anyone's access.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly scope: AccessScopeService, private readonly insights: InsightsService) {}

  async overview(tx: Tx, a: SchoolActor, today: Date, threshold: number, withInsights: boolean): Promise<SchoolAnalytics> {
    const year = await tx.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } });
    const yearId = year?.id ?? '00000000-0000-0000-0000-000000000000';
    const active = await tx.student.count({ where: { status: 'ACTIVE' } });

    const weeklyAll = await tx.$queryRaw<{ wk: Date; att: bigint; base: bigint; days: bigint }[]>`
      SELECT date_trunc('week', s.date)::date AS wk, count(DISTINCT s.date) AS days,
             count(*) FILTER (WHERE r.status IN ('PRESENT', 'LATE')) AS att,
             count(*) FILTER (WHERE r.status <> 'EXCUSED') AS base
      FROM attendance_records r JOIN attendance_sessions s ON s.id = r.session_id
      WHERE s.date > ${addDays(today, -56)} AND s.date <= ${today}
      GROUP BY 1 ORDER BY 1`;
    // A week only just begun (one or two days) would swing the trend; leave it out until it has three days.
    const weeklyRows = weeklyAll.filter((w, i) => i < weeklyAll.length - 1 || Number(w.days) >= 3);
    const classRows = await tx.$queryRaw<{ section_id: string; class_name: string; sort: number; att: bigint; base: bigint }[]>`
      SELECT sec.id AS section_id, g.name || ' ' || sec.name AS class_name, g.sort_order AS sort,
             count(r.id) FILTER (WHERE r.status IN ('PRESENT', 'LATE')) AS att,
             count(r.id) FILTER (WHERE r.status <> 'EXCUSED') AS base
      FROM sections sec JOIN grades g ON g.id = sec.grade_id
      LEFT JOIN attendance_sessions s ON s.section_id = sec.id AND s.date > ${addDays(today, -30)} AND s.date <= ${today}
      LEFT JOIN attendance_records r ON r.session_id = s.id
      WHERE sec.academic_year_id = ${yearId}::uuid
      GROUP BY sec.id, g.name, sec.name, g.sort_order ORDER BY g.sort_order, sec.name`;
    const totalAtt = classRows.reduce((s, r) => s + Number(r.att), 0);
    const totalBase = classRows.reduce((s, r) => s + Number(r.base), 0);

    // The latest exam this year with marks entered.
    const exam = await tx.exam.findFirst({
      where: { academicYearId: yearId, papers: { some: { marks: { some: {} } } } },
      orderBy: { startDate: 'desc' }, select: { id: true, name: true },
    });
    let results: SchoolAnalytics['results'] = null;
    if (exam) {
      const rows = await tx.$queryRaw<{ grade: string; sort: number; subject: string; got: number; max: number; passed: bigint; papers: bigint }[]>`
        SELECT g.name AS grade, g.sort_order AS sort, sub.name AS subject,
               sum(CASE WHEN m.is_absent OR m.marks_obtained IS NULL THEN 0 ELSE m.marks_obtained END)::float8 AS got,
               sum(p.max_marks)::float8 AS max,
               count(*) FILTER (WHERE NOT m.is_absent AND m.marks_obtained >= coalesce(p.passing_marks, 0)) AS passed,
               count(*) AS papers
        FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id JOIN grades g ON g.id = p.grade_id JOIN subjects sub ON sub.id = p.subject_id
        WHERE p.exam_id = ${exam.id}::uuid
        GROUP BY g.name, g.sort_order, sub.name`;
      const by = <K extends 'grade' | 'subject'>(k: K) => {
        const m = new Map<string, { got: number; max: number; sort: number }>();
        for (const r of rows) {
          const x = m.get(r[k]) ?? { got: 0, max: 0, sort: r.sort };
          x.got += r.got; x.max += r.max;
          m.set(r[k], x);
        }
        return [...m].map(([name, x]) => ({ name, sort: x.sort, averagePercent: pct(x.got, x.max) }));
      };
      results = {
        exam: exam.name,
        averagePercent: pct(rows.reduce((s, r) => s + r.got, 0), rows.reduce((s, r) => s + r.max, 0)),
        passRate: pct(rows.reduce((s, r) => s + Number(r.passed), 0), rows.reduce((s, r) => s + Number(r.papers), 0)),
        byClass: by('grade').sort((x, y) => x.sort - y.sort).map((x) => ({ className: x.name, averagePercent: x.averagePercent })),
        bySubject: by('subject').sort((x, y) => (x.averagePercent ?? 0) - (y.averagePercent ?? 0)).map((x) => ({ subject: x.name, averagePercent: x.averagePercent })),
      };
    }

    let needing: SchoolAnalytics['studentsNeedingAttention'] = null;
    if (withInsights) {
      const perClass = [];
      for (const r of classRows) {
        const ins = await this.insights.forSection(tx, r.section_id, today, threshold);
        if (ins) perClass.push({ sectionId: r.section_id, className: r.class_name, high: ins.summary.flagged.high, medium: ins.summary.flagged.medium });
      }
      needing = {
        high: perClass.reduce((s, c) => s + c.high, 0), medium: perClass.reduce((s, c) => s + c.medium, 0),
        topClasses: perClass.filter((c) => c.high + c.medium > 0).sort((x, y) => y.high - x.high || y.medium - x.medium).slice(0, 5),
      };
    }

    let fees: SchoolAnalytics['fees'] = null;
    if (this.scope.has(a, 'fees:read', 'ALL')) {
      const inv = await tx.feeInvoice.aggregate({ where: { academicYearId: yearId, status: { not: 'CANCELLED' } }, _sum: { netPaise: true, paidPaise: true } });
      const overdue = await tx.feeInvoice.findMany({ where: { academicYearId: yearId, status: { in: ['DUE', 'PARTIAL'] }, dueDate: { lt: today } }, select: { netPaise: true, paidPaise: true } });
      const billed = inv._sum.netPaise ?? 0;
      const collected = inv._sum.paidPaise ?? 0;
      fees = {
        billedPaise: billed, collectedPaise: collected, collectionRate: pct(collected, billed),
        overdueInvoices: overdue.length, overduePaise: overdue.reduce((s, i) => s + Math.max(0, i.netPaise - i.paidPaise), 0),
      };
    }

    let admissions: SchoolAnalytics['admissions'] = null;
    if (this.scope.has(a, 'admissions:read', 'ALL')) {
      const g = await tx.admissionApplication.groupBy({ by: ['status'], _count: { _all: true } });
      admissions = { byStatus: Object.fromEntries(g.map((x) => [x.status, x._count._all])) };
    }

    let library: SchoolAnalytics['library'] = null;
    if (this.scope.has(a, 'library:read', 'ALL')) {
      const [onLoan, overdue] = await Promise.all([
        tx.libraryLoan.count({ where: { returnedOn: null } }),
        tx.libraryLoan.count({ where: { returnedOn: null, dueOn: { lt: today } } }),
      ]);
      library = { onLoan, overdue };
    }

    let staff: SchoolAnalytics['staff'] = null;
    if (this.scope.has(a, 'hr.leave:read', 'ALL') && this.scope.has(a, 'hr.attendance:read', 'ALL')) {
      const [pendingLeave, marked, present] = await Promise.all([
        tx.staffLeaveRequest.count({ where: { status: 'PENDING' } }),
        tx.staffAttendance.count({ where: { date: today } }),
        tx.staffAttendance.count({ where: { date: today, status: { in: ['PRESENT', 'HALF_DAY'] } } }),
      ]);
      staff = { pendingLeave, markedToday: marked, presentToday: present };
    }

    return {
      generatedFor: isoDate(today), academicYear: year?.name ?? null, students: { active },
      attendance: {
        weekly: weeklyRows.map((r) => ({ weekStart: isoDate(r.wk), percent: pct(Number(r.att), Number(r.base)) })),
        last30Days: pct(totalAtt, totalBase),
        byClass: classRows.map((r) => ({ sectionId: r.section_id, className: r.class_name, percent: pct(Number(r.att), Number(r.base)) })),
        threshold,
      },
      results, studentsNeedingAttention: needing, fees, admissions, library, staff,
    };
  }
}

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** Plain-English highlights, shown with or without a language model. */
export function schoolHighlights(s: SchoolAnalytics): string[] {
  const out: string[] = [];
  const att = s.attendance;
  if (att.last30Days !== null) {
    const low = att.byClass.filter((c) => c.percent !== null && c.percent < att.threshold);
    out.push(`Attendance over the last 30 days is ${att.last30Days}%${low.length ? `; ${low.length} class${low.length === 1 ? ' is' : 'es are'} below ${att.threshold}% (${low.slice(0, 3).map((c) => `${c.className} ${c.percent}%`).join(', ')})` : ''}.`);
    const w = att.weekly.filter((x) => x.percent !== null);
    if (w.length >= 2) {
      const d = round1(w[w.length - 1].percent! - w[w.length - 2].percent!);
      if (Math.abs(d) >= 2) out.push(`This week's attendance is ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} points on last week.`);
    }
  }
  if (s.results?.averagePercent != null) {
    const weakest = s.results.bySubject[0];
    out.push(`${s.results.exam}: school average ${s.results.averagePercent}%, ${s.results.passRate}% of papers passed${weakest ? `; weakest subject ${weakest.subject} (${weakest.averagePercent}%)` : ''}.`);
  }
  if (s.studentsNeedingAttention) {
    const n = s.studentsNeedingAttention;
    out.push(`${n.high} ${n.high === 1 ? 'student needs' : 'students need'} attention first and ${n.medium} ${n.medium === 1 ? 'has' : 'have'} one concern${n.topClasses[0] ? `; most in ${n.topClasses[0].className}` : ''}.`);
  }
  if (s.fees) out.push(`Fees: ${inr(s.fees.collectedPaise)} of ${inr(s.fees.billedPaise)} collected (${s.fees.collectionRate ?? 0}%); ${s.fees.overdueInvoices} invoices overdue (${inr(s.fees.overduePaise)}).`);
  if (s.library?.overdue) out.push(`${s.library.overdue} library book${s.library.overdue === 1 ? ' is' : 's are'} overdue.`);
  if (s.staff?.pendingLeave) out.push(`${s.staff.pendingLeave} staff leave request${s.staff.pendingLeave === 1 ? ' is' : 's are'} waiting for a decision.`);
  return out;
}
