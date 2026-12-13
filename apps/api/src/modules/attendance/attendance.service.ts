import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { addDays, dateOnly, daysBetween, isoDate, isoWeekday } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService, type PortalSettings } from '../access/school-settings.service.js';

const NIL = '00000000-0000-0000-0000-000000000000';

export interface Tally { present: number; absent: number; late: number; excused: number; total: number; percent: number | null }

/** Attended = present + late. Excused days are left out of the base. */
export function tally(statuses: string[]): Tally {
  const t = { present: 0, absent: 0, late: 0, excused: 0, total: statuses.length };
  for (const s of statuses) {
    if (s === 'PRESENT') t.present++;
    else if (s === 'ABSENT') t.absent++;
    else if (s === 'LATE') t.late++;
    else if (s === 'EXCUSED') t.excused++;
  }
  const base = t.total - t.excused;
  return { ...t, percent: base > 0 ? Math.round(((t.present + t.late) / base) * 1000) / 10 : null };
}

@Injectable()
export class AttendanceService {
  constructor(private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService) {}

  /**
   * Who may take or correct a roll call:
   *   - the date is not in the future and lies in the section's academic year;
   *   - school-wide markers (ALL) may correct any past date;
   *   - teachers only within the school's edit window, and only for their own
   *     work: the class teacher for the daily roll call, the subject teacher
   *     (by timetable or teaching assignment) for a period.
   */
  async checkCanMark(tx: Tx, a: SchoolActor, sectionId: string, dateStr: string, periodId?: string, subjectId?: string) {
    const date = dateOnly(dateStr);
    const cfg = await this.settings.get(a.schoolId);
    const today = await this.settings.today(a.schoolId);
    const section = await tx.section.findUnique({ where: { id: sectionId }, include: { academicYear: true, grade: true } });
    if (!section) throw new NotFoundException('Section not found');
    if (date > today) throw new BadRequestException('Attendance cannot be marked for a future date');
    if (date < section.academicYear.startDate || date > section.academicYear.endDate) throw new BadRequestException('The date is outside the section\'s academic year');

    const all = this.scope.has(a, 'attendance:mark', 'ALL');
    if (!all && daysBetween(date, today) > cfg.attendanceEditWindowDays) {
      throw new ForbiddenException(`Teachers can mark or correct attendance up to ${cfg.attendanceEditWindowDays} days back. Ask the school office for older changes.`);
    }

    let period = null;
    let resolvedSubjectId: string | null = subjectId ?? null;
    if (periodId) {
      period = await tx.period.findUnique({ where: { id: periodId } });
      if (!period) throw new NotFoundException('Period not found');
      if (period.isBreak) throw new BadRequestException('No attendance is taken in a break');
      const slot = await tx.timetableEntry.findUnique({
        where: { sectionId_dayOfWeek_periodId: { sectionId, dayOfWeek: isoWeekday(date), periodId } },
        select: { subjectId: true, staffId: true },
      });
      resolvedSubjectId = resolvedSubjectId ?? slot?.subjectId ?? null;
      if (!all) {
        const bySlot = slot && slot.staffId === a.staffId;
        const bySubject = resolvedSubjectId && this.scope.has(a, 'attendance:mark', 'ASSIGNED') && (await this.scope.teaches(tx, a.staffId, sectionId, resolvedSubjectId));
        if (!(this.scope.has(a, 'attendance:mark', 'ASSIGNED') && (bySlot || bySubject))) {
          throw new ForbiddenException(`You do not teach ${section.grade.name} ${section.name} in this period`);
        }
      }
    } else {
      await this.scope.assertClassTeacher(tx, a, 'attendance:mark', sectionId);
    }
    return { section, date, period, subjectId: resolvedSubjectId, cfg, today, editable: true };
  }

  findSession(tx: Tx, sectionId: string, date: Date, periodId?: string) {
    return tx.attendanceSession.findFirst({ where: { sectionId, date, periodId: periodId ?? null } });
  }

  /** Students on the section's roll (active enrollments), with any approved leave on that date. */
  async roster(tx: Tx, sectionId: string, date: Date) {
    const enrollments = await tx.enrollment.findMany({
      where: { sectionId, status: 'ACTIVE' },
      orderBy: [{ rollNumber: 'asc' }],
      select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
    });
    const leaves = await tx.studentLeaveRequest.findMany({
      where: { status: 'APPROVED', fromDate: { lte: date }, toDate: { gte: date }, studentId: { in: enrollments.map((e) => e.student.id) } },
      select: { studentId: true, reason: true },
    });
    const onLeave = new Map(leaves.map((l) => [l.studentId, l.reason]));
    return enrollments.map((e) => ({ ...e.student, rollNumber: e.rollNumber, leaveReason: onLeave.get(e.student.id) ?? null }));
  }

  /** Per-student summary over a date range: daily roll calls, plus subject-wise from period roll calls. */
  async studentSummary(tx: Tx, studentId: string, from: Date, to: Date) {
    const records = await tx.attendanceRecord.findMany({
      where: { studentId, session: { date: { gte: from, lte: to } } },
      select: { status: true, remark: true, session: { select: { date: true, periodId: true, period: { select: { name: true } }, subject: { select: { id: true, name: true } } } } },
      orderBy: { session: { date: 'desc' } },
    });
    const daily = records.filter((r) => !r.session.periodId);
    const periodWise = records.filter((r) => r.session.periodId);
    const byMonth = new Map<string, string[]>();
    for (const r of daily) {
      const m = isoDate(r.session.date).slice(0, 7);
      byMonth.set(m, [...(byMonth.get(m) ?? []), r.status]);
    }
    const bySubject = new Map<string, { subject: { id: string; name: string }; statuses: string[] }>();
    for (const r of periodWise) {
      if (!r.session.subject) continue;
      const cur = bySubject.get(r.session.subject.id) ?? { subject: r.session.subject, statuses: [] };
      cur.statuses.push(r.status);
      bySubject.set(r.session.subject.id, cur);
    }
    const basis = daily.length ? daily : periodWise;
    return {
      from: isoDate(from), to: isoDate(to),
      basis: daily.length ? 'DAILY' : periodWise.length ? 'PERIOD' : 'NONE',
      overall: tally(basis.map((r) => r.status)),
      monthly: [...byMonth].sort(([x], [y]) => x.localeCompare(y)).map(([month, s]) => ({ month, ...tally(s) })),
      subjectWise: [...bySubject.values()].map((x) => ({ subject: x.subject, ...tally(x.statuses) })),
      history: (daily.length ? daily : periodWise).map((r) => ({
        date: isoDate(r.session.date), status: r.status, remark: r.remark, period: r.session.period?.name ?? null, subject: r.session.subject?.name ?? null,
      })),
    };
  }

  /** Year-to-date range for a student's current academic year. */
  async yearRange(tx: Tx, studentId: string, today: Date) {
    const enr = await this.scope.currentEnrollment(tx, studentId);
    const from = enr?.academicYear.startDate ?? addDays(today, -365);
    const to = enr && enr.academicYear.endDate < today ? enr.academicYear.endDate : today;
    return { from, to };
  }

  settingsFor(a: SchoolActor): Promise<PortalSettings> {
    return this.settings.get(a.schoolId);
  }

  static NIL = NIL;
}
