import { Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor } from '../../common/decorators.js';
import { addDays, isoDate, isoWeekday } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { balanceDue } from '../fees/fee-math.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AttendanceService, tally } from '../attendance/attendance.service.js';
import { ANNOUNCEMENT_SELECT, AnnouncementsController } from '../communication/announcements.controller.js';
import { ResultsService } from '../exams/results.service.js';

/**
 * Dashboards for the three portals. Each one is assembled from the same scoped
 * queries as the module endpoints, so a dashboard can never show more than the
 * user could open directly.
 */
@ApiTags('Portals')
@ApiCookieAuth()
@Controller('portal')
export class PortalController {
  constructor(
    private readonly db: TenantDb,
    private readonly scope: AccessScopeService,
    private readonly settings: SchoolSettingsService,
    private readonly attendance: AttendanceService,
    private readonly results: ResultsService,
  ) {}

  private async notices(tx: Tx, a: SchoolActor) {
    if (!this.scope.has(a, 'announcements:read')) return { announcements: [], events: [] };
    const where = await AnnouncementsController.visibleWhere(tx, this.scope, a);
    const today = await this.settings.today(a.schoolId);
    return {
      announcements: await tx.announcement.findMany({ where, select: ANNOUNCEMENT_SELECT, orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }], take: 5 }),
      events: await tx.announcement.findMany({ where: { AND: [where, { eventDate: { gte: today } }] }, select: ANNOUNCEMENT_SELECT, orderBy: { eventDate: 'asc' }, take: 5 }),
    };
  }

  @Get('children')
  @ApiOperation({ summary: 'Parent portal: linked children with their class and headline numbers' })
  children(@CurrentSchoolActor() a: SchoolActor) {
    if (a.userType !== 'GUARDIAN' || !a.guardianId) throw new ForbiddenException('For parent accounts');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const kids = await tx.student.findMany({
        where: this.scope.studentWhere(a, 'students:read'), orderBy: { dateOfBirth: 'desc' },
        select: { id: true, firstName: true, lastName: true, admissionNumber: true, guardians: { where: { guardianId: a.guardianId! }, select: { relationship: true } } },
      });
      const out = [];
      for (const k of kids) {
        const enr = await this.scope.currentEnrollment(tx, k.id);
        const range = await this.attendance.yearRange(tx, k.id, today);
        const att = this.scope.has(a, 'attendance:read') ? (await this.attendance.studentSummary(tx, k.id, range.from, range.to)).overall : null;
        const pendingHomework = enr ? await tx.homework.count({ where: { sectionId: enr.sectionId, dueAt: { gte: new Date() }, allowSubmissions: true, submissions: { none: { studentId: k.id, status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } } } } }) : 0;
        out.push({
          id: k.id, firstName: k.firstName, lastName: k.lastName, admissionNumber: k.admissionNumber, relationship: k.guardians[0]?.relationship ?? null,
          section: enr ? { id: enr.section.id, label: `${enr.section.grade.name} ${enr.section.name}`, rollNumber: enr.rollNumber } : null,
          attendancePercent: att?.percent ?? null, pendingHomework,
        });
      }
      return out;
    });
  }

  @Get('students/:studentId/dashboard')
  @ApiOperation({ summary: 'Student portal dashboard (also the parent view of one child)' })
  student(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'students:read');
      const today = await this.settings.today(a.schoolId);
      const now = new Date();
      const student = await tx.student.findUniqueOrThrow({
        where: { id: studentId },
        select: {
          id: true, admissionNumber: true, firstName: true, lastName: true, dateOfBirth: true, gender: true, bloodGroup: true, status: true,
          guardians: { select: { relationship: true, isPrimary: true, guardian: { select: { fullName: true, phone: true } } } },
        },
      });
      const enr = await this.scope.currentEnrollment(tx, studentId);
      const classTeacher = enr?.section.classTeacherId
        ? await tx.staffProfile.findUnique({ where: { id: enr.section.classTeacherId }, select: { user: { select: { fullName: true, email: true } } } })
        : null;

      // Attendance (year to date, and the last 7 marked days).
      let attendance = null;
      if (this.scope.has(a, 'attendance:read')) {
        const range = await this.attendance.yearRange(tx, studentId, today);
        const s = await this.attendance.studentSummary(tx, studentId, range.from, range.to);
        const cfg = await this.settings.get(a.schoolId);
        attendance = { ...s.overall, shortageThreshold: cfg.attendanceShortagePercent, recent: s.history.slice(0, 7), monthly: s.monthly };
      }

      // Homework still to do.
      let homework = null;
      if (enr && this.scope.has(a, 'homework:read')) {
        const pending = await tx.homework.findMany({
          where: { sectionId: enr.sectionId, dueAt: { gte: addDays(now, -14) }, allowSubmissions: true, submissions: { none: { studentId, status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } } } },
          orderBy: { dueAt: 'asc' }, take: 6,
          select: { id: true, title: true, dueAt: true, subject: { select: { name: true } }, submissions: { where: { studentId }, select: { status: true } } },
        });
        homework = pending.map((h) => ({ id: h.id, title: h.title, dueAt: h.dueAt, subject: h.subject.name, overdue: h.dueAt < now, returned: h.submissions[0]?.status === 'RETURNED' }));
      }

      // Exams coming up and results.
      let upcomingExams = null;
      let results = null;
      if (enr && this.scope.has(a, 'exams:read')) {
        upcomingExams = await tx.examPaper.findMany({
          where: { gradeId: enr.section.gradeId, date: { gte: today, lte: addDays(today, 60) }, exam: { academicYearId: enr.academicYearId, ...(a.userType !== 'STAFF' ? { schedulePublished: true } : {}) } },
          orderBy: [{ date: 'asc' }, { startTime: 'asc' }], take: 8,
          select: { id: true, date: true, startTime: true, durationMins: true, maxMarks: true, subject: { select: { name: true } }, exam: { select: { id: true, name: true } } },
        });
        const published = await tx.exam.findMany({
          where: { academicYearId: enr.academicYearId, resultsPublishedAt: { not: null }, papers: { some: { gradeId: enr.section.gradeId, marks: { some: { studentId } } } } },
          select: { id: true }, orderBy: { startDate: 'asc' },
        });
        if (published.length) {
          const r = await this.results.studentResults(tx, studentId, enr.academicYearId, enr.section.gradeId, enr.sectionId, published.map((e) => e.id));
          const latest = r.exams[r.exams.length - 1];
          results = {
            latest: latest ? { exam: latest.exam, total: latest.total, subjects: latest.subjects.map((s) => ({ subject: s.subject.name, marks: s.marks, maxMarks: s.maxMarks, percent: s.percent, grade: s.grade?.label ?? null, isAbsent: s.isAbsent, classAveragePercent: s.classAveragePercent })) } : null,
            trend: r.exams.map((e) => ({ exam: e.exam.name, percent: e.total.percent })),
            performance: r.reportCard.subjects.map((s) => ({ subject: s.subject.name, percent: s.percent, grade: s.grade?.label ?? null })),
            overallPercent: r.reportCard.overallPercent,
          };
        }
      }

      // Today's classes.
      let today_ = null;
      if (enr && this.scope.has(a, 'timetable:read')) {
        today_ = await tx.timetableEntry.findMany({
          where: { sectionId: enr.sectionId, dayOfWeek: isoWeekday(today) }, orderBy: { period: { sortOrder: 'asc' } },
          select: { period: { select: { name: true, startTime: true, endTime: true } }, subject: { select: { name: true } }, staff: { select: { user: { select: { fullName: true } } } }, room: true },
        });
      }

      // Fees: what is due, only for those who may see this student's fees (parents, the office).
      let fees = null;
      if (enr && this.scope.has(a, 'fees:read') && (await tx.student.count({ where: { AND: [{ id: studentId }, this.scope.studentWhere(a, 'fees:read')] } }))) {
        const open = await tx.feeInvoice.findMany({ where: { studentId, academicYearId: enr.academicYearId, status: { in: ['DUE', 'PARTIAL'] } }, orderBy: { dueDate: 'asc' } });
        const owed = open.map((i) => ({ i, bal: balanceDue(i, today) })).filter((x) => x.bal > 0);
        const next = owed[0];
        fees = {
          duePaise: owed.reduce((n, x) => n + x.bal, 0),
          overduePaise: owed.filter((x) => today > x.i.dueDate).reduce((n, x) => n + x.bal, 0),
          nextDue: next ? { invoiceId: next.i.id, title: next.i.title, dueDate: next.i.dueDate, balancePaise: next.bal, overdue: today > next.i.dueDate } : null,
        };
      }

      const remarks = this.scope.has(a, 'remarks:read')
        ? await tx.studentRemark.findMany({ where: { studentId, ...(a.userType === 'STAFF' ? {} : { sharedWithFamily: true }) }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, category: true, text: true, createdAt: true, staff: { select: { user: { select: { fullName: true } } } } } })
        : [];

      return {
        student: { ...student, guardians: a.userType === 'STAFF' || this.scope.has(a, 'guardians:read') ? student.guardians : [] },
        enrollment: enr ? { academicYear: enr.academicYear.name, section: { id: enr.section.id, label: `${enr.section.grade.name} ${enr.section.name}` }, rollNumber: enr.rollNumber, classTeacher: classTeacher?.user ?? null } : null,
        date: isoDate(today), attendance, homework, upcomingExams, results, todayClasses: today_, remarks, fees,
        ...(await this.notices(tx, a)),
      };
    });
  }

  @Get('teacher/dashboard')
  @ApiOperation({ summary: 'Teacher portal dashboard built from the teacher\'s real assignments' })
  teacher(@CurrentSchoolActor() a: SchoolActor) {
    if (!a.staffId) throw new ForbiddenException('For teaching staff');
    const staffId = a.staffId;
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const cfg = await this.settings.get(a.schoolId);
      const staff = await tx.staffProfile.findUnique({ where: { id: staffId }, select: { employeeCode: true, designation: true, staffType: true, qualifications: true, department: { select: { name: true } } } });
      if (!staff) throw new NotFoundException();

      const classTeacherOf = await tx.section.findMany({
        where: { classTeacherId: staffId, academicYear: { isCurrent: true } },
        select: { id: true, name: true, room: true, grade: { select: { id: true, name: true } }, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } },
      });
      const assignments = await tx.teachingAssignment.findMany({
        where: { staffId, academicYear: { isCurrent: true } },
        select: { subject: { select: { id: true, name: true } }, section: { select: { id: true, name: true, gradeId: true, grade: { select: { id: true, name: true, sortOrder: true } }, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } } } },
        orderBy: [{ section: { grade: { sortOrder: 'asc' } } }, { section: { name: 'asc' } }],
      });
      const classes = new Map<string, { sectionId: string; label: string; gradeId: string; strength: number; isClassTeacher: boolean; subjects: { id: string; name: string }[] }>();
      for (const s of classTeacherOf) classes.set(s.id, { sectionId: s.id, label: `${s.grade.name} ${s.name}`, gradeId: s.grade.id, strength: s._count.enrollments, isClassTeacher: true, subjects: [] });
      for (const t of assignments) {
        const c = classes.get(t.section.id) ?? { sectionId: t.section.id, label: `${t.section.grade.name} ${t.section.name}`, gradeId: t.section.gradeId, strength: t.section._count.enrollments, isClassTeacher: false, subjects: [] };
        c.subjects.push(t.subject);
        classes.set(t.section.id, c);
      }

      const todayClasses = await tx.timetableEntry.findMany({
        where: { staffId, dayOfWeek: isoWeekday(today), academicYear: { isCurrent: true } }, orderBy: { period: { sortOrder: 'asc' } },
        select: { period: { select: { id: true, name: true, startTime: true, endTime: true } }, subject: { select: { id: true, name: true } }, section: { select: { id: true, name: true, grade: { select: { name: true } } } }, room: true },
      });

      const attendanceToday = [];
      for (const s of classTeacherOf) {
        const session = await tx.attendanceSession.findFirst({ where: { sectionId: s.id, date: today, periodId: null }, select: { records: { select: { status: true } } } });
        attendanceToday.push({ sectionId: s.id, label: `${s.grade.name} ${s.name}`, strength: s._count.enrollments, marked: Boolean(session), ...tally(session?.records.map((r) => r.status) ?? []) });
      }
      const shortage: { studentId: string; sectionId: string; percent: number }[] = [];
      for (const s of classTeacherOf) {
        const rows = await tx.attendanceRecord.groupBy({ by: ['studentId', 'status'], where: { session: { sectionId: s.id, periodId: null } }, _count: { _all: true } });
        const per = new Map<string, string[]>();
        for (const r of rows) per.set(r.studentId, [...(per.get(r.studentId) ?? []), ...Array<string>(r._count._all).fill(r.status)]);
        for (const [studentId, st] of per) {
          const t = tally(st);
          if (t.percent !== null && t.percent < cfg.attendanceShortagePercent) shortage.push({ studentId, sectionId: s.id, percent: t.percent });
        }
      }
      const shortageStudents = shortage.length
        ? (await tx.student.findMany({ where: { id: { in: shortage.map((x) => x.studentId) } }, select: { id: true, firstName: true, lastName: true } }))
          .map((st) => ({ ...st, percent: shortage.find((x) => x.studentId === st.id)!.percent }))
          .sort((x, y) => x.percent - y.percent)
        : [];

      const toGrade = await tx.homework.findMany({
        where: { OR: [{ createdById: staffId }, { AND: assignments.length ? [{ OR: assignments.map((t) => ({ sectionId: t.section.id, subjectId: t.subject.id })) }] : [{ id: '00000000-0000-0000-0000-000000000000' }] }], submissions: { some: { status: { in: ['SUBMITTED', 'LATE'] } } } },
        orderBy: { dueAt: 'desc' }, take: 8,
        select: { id: true, title: true, dueAt: true, subject: { select: { name: true } }, section: { select: { name: true, grade: { select: { name: true } } } }, _count: { select: { submissions: { where: { status: { in: ['SUBMITTED', 'LATE'] } } } } } },
      });

      const pairs = assignments.map((t) => ({ gradeId: t.section.gradeId, subjectId: t.subject.id }));
      const upcomingPapers = pairs.length
        ? await tx.examPaper.findMany({
          where: { OR: pairs, date: { gte: today, lte: addDays(today, 45) }, exam: { academicYear: { isCurrent: true } } },
          orderBy: [{ date: 'asc' }, { startTime: 'asc' }], take: 8,
          select: { id: true, date: true, startTime: true, maxMarks: true, subject: { select: { name: true } }, grade: { select: { name: true } }, exam: { select: { id: true, name: true } } },
        })
        : [];
      // Marks still to enter: papers already written, results not yet published.
      const marksDue = [];
      if (pairs.length) {
        const written = await tx.examPaper.findMany({
          where: { OR: pairs, date: { lte: today }, exam: { resultsPublishedAt: null, academicYear: { isCurrent: true } } },
          select: { id: true, gradeId: true, subjectId: true, subject: { select: { name: true } }, exam: { select: { id: true, name: true } }, marks: { select: { studentId: true } } },
        });
        for (const p of written) {
          for (const t of assignments.filter((x) => x.section.gradeId === p.gradeId && x.subject.id === p.subjectId)) {
            const roll = await tx.enrollment.findMany({ where: { sectionId: t.section.id, status: 'ACTIVE' }, select: { studentId: true } });
            const entered = p.marks.filter((m) => roll.some((r) => r.studentId === m.studentId)).length;
            if (entered < roll.length) marksDue.push({ examId: p.exam.id, exam: p.exam.name, paperId: p.id, sectionId: t.section.id, section: `${t.section.grade.name} ${t.section.name}`, subject: p.subject.name, entered, strength: roll.length });
          }
        }
      }

      const pendingLeave = classTeacherOf.length
        ? await tx.studentLeaveRequest.count({ where: { status: 'PENDING', student: { enrollments: { some: { status: 'ACTIVE', sectionId: { in: classTeacherOf.map((s) => s.id) } } } } } })
        : 0;

      return {
        date: isoDate(today), profile: { ...staff, fullName: a.fullName, email: a.email },
        classes: [...classes.values()], todayClasses, attendanceMode: cfg.attendanceMode, attendanceToday,
        attendanceShortage: { threshold: cfg.attendanceShortagePercent, students: shortageStudents.slice(0, 10) },
        toGrade: toGrade.map((h) => ({ id: h.id, title: h.title, dueAt: h.dueAt, subject: h.subject.name, section: `${h.section.grade.name} ${h.section.name}`, pending: h._count.submissions })),
        upcomingPapers, marksDue, pendingLeave,
        ...(await this.notices(tx, a)),
      };
    });
  }

  @Get('management/summary')
  @ApiOperation({ summary: 'Portal activity for the management overview (attendance today, exams, announcements)' })
  management(@CurrentSchoolActor() a: SchoolActor) {
    if (!this.scope.has(a, 'dashboard:read')) throw new ForbiddenException('Missing permission: dashboard:read');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const records = this.scope.has(a, 'attendance:read', 'ALL')
        ? await tx.attendanceRecord.findMany({ where: { session: { date: today, periodId: null } }, select: { status: true } })
        : [];
      const sections = await tx.section.count({ where: { academicYear: { isCurrent: true } } });
      const marked = await tx.attendanceSession.count({ where: { date: today, periodId: null } });
      const thirty = this.scope.has(a, 'attendance:read', 'ALL')
        ? await tx.attendanceRecord.findMany({ where: { session: { periodId: null, date: { gte: addDays(today, -30), lte: today } } }, select: { status: true } })
        : [];
      const exams = this.scope.has(a, 'exams:read', 'ALL')
        ? await tx.exam.findMany({ where: { academicYear: { isCurrent: true }, endDate: { gte: addDays(today, -30) } }, orderBy: { startDate: 'asc' }, take: 5, select: { id: true, name: true, startDate: true, endDate: true, schedulePublished: true, resultsPublishedAt: true } })
        : [];
      return {
        date: isoDate(today),
        attendanceToday: { ...tally(records.map((r) => r.status)), sectionsMarked: marked, sections },
        attendance30Days: tally(thirty.map((r) => r.status)),
        exams,
        pendingLeave: this.scope.has(a, 'student_leave:read', 'ALL') ? await tx.studentLeaveRequest.count({ where: { status: 'PENDING' } }) : null,
        fees: this.scope.has(a, 'fees:read', 'ALL') ? await this.feeSnapshot(tx, today) : null,
        ...(await this.notices(tx, a)),
      };
    });
  }

  /** Collected today and in the last 30 days, and what is overdue, for the current year. */
  private async feeSnapshot(tx: Tx, today: Date) {
    const sum = async (from: Date) => (await tx.feePayment.aggregate({ where: { status: 'SUCCESS', paidAt: { gte: from } }, _sum: { amountPaise: true } }))._sum.amountPaise ?? 0;
    const open = await tx.feeInvoice.findMany({ where: { academicYear: { isCurrent: true }, status: { in: ['DUE', 'PARTIAL'] }, dueDate: { lt: today } } });
    const overdue = open.map((i) => balanceDue(i, today)).filter((b) => b > 0);
    return { collectedTodayPaise: await sum(today), collected30DaysPaise: await sum(addDays(today, -29)), overduePaise: overdue.reduce((n, b) => n + b, 0), overdueInvoices: overdue.length };
  }
}
