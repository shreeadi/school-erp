import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly, daysBetween, isoDate, isoWeekday } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AttendanceService, tally } from './attendance.service.js';
import { DateQueryDto, MonthQueryDto, RangeQueryDto, RollQueryDto, SaveRollDto } from './dto.js';

@ApiTags('Attendance')
@ApiCookieAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly db: TenantDb,
    private readonly scope: AccessScopeService,
    private readonly svc: AttendanceService,
    private readonly settings: SchoolSettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get('my-classes')
  @RequirePermissions('attendance:mark')
  @ApiOperation({ summary: 'Roll calls the signed-in teacher takes on a date: daily for class-teacher sections, per period from the timetable' })
  myClasses(@CurrentSchoolActor() a: SchoolActor, @Query() q: DateQueryDto) {
    if (!a.staffId) throw new ForbiddenException('Only staff take attendance');
    const staffId = a.staffId;
    return this.db.run(async (tx) => {
      const cfg = await this.settings.get(a.schoolId);
      const date = q.date ? dateOnly(q.date) : await this.settings.today(a.schoolId);
      const sectionSelect = { id: true, name: true, grade: { select: { name: true } }, _count: { select: { enrollments: { where: { status: 'ACTIVE' as const } } } } };
      const daily = await tx.section.findMany({ where: { classTeacherId: staffId, academicYear: { isCurrent: true } }, select: sectionSelect });
      const periods = cfg.attendanceMode === 'PERIOD'
        ? await tx.timetableEntry.findMany({
          where: { staffId, dayOfWeek: isoWeekday(date), academicYear: { isCurrent: true } },
          select: { period: true, subject: { select: { id: true, name: true } }, section: { select: sectionSelect } },
          orderBy: { period: { sortOrder: 'asc' } },
        })
        : [];
      const sessions = await tx.attendanceSession.findMany({
        where: { date, sectionId: { in: [...daily.map((s) => s.id), ...periods.map((p) => p.section.id)] } },
        select: { sectionId: true, periodId: true, records: { select: { status: true } } },
      });
      const find = (sectionId: string, periodId: string | null) => sessions.find((s) => s.sectionId === sectionId && s.periodId === periodId);
      const label = (s: { name: string; grade: { name: string } }) => `${s.grade.name} ${s.name}`;
      return {
        date: isoDate(date), mode: cfg.attendanceMode, workingDay: cfg.workingDays.includes(isoWeekday(date)),
        rollCalls: [
          ...daily.map((s) => {
            const done = find(s.id, null);
            return { sectionId: s.id, section: label(s), periodId: null, period: null, subject: null, strength: s._count.enrollments, marked: Boolean(done), summary: done ? tally(done.records.map((r) => r.status)) : null };
          }),
          ...periods.map((p) => {
            const done = find(p.section.id, p.period.id);
            return { sectionId: p.section.id, section: label(p.section), periodId: p.period.id, period: `${p.period.name} (${p.period.startTime})`, subject: p.subject, strength: p.section._count.enrollments, marked: Boolean(done), summary: done ? tally(done.records.map((r) => r.status)) : null };
          }),
        ],
      };
    });
  }

  @Get('roll')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'The roll for a section on a date, with saved statuses and approved leave' })
  roll(@CurrentSchoolActor() a: SchoolActor, @Query() q: RollQueryDto) {
    return this.db.run(async (tx) => {
      const section = await tx.section.findFirst({ where: { AND: [{ id: q.sectionId }, this.scope.sectionWhere(a, 'attendance:read')] }, select: { id: true, name: true, grade: { select: { name: true } } } });
      if (!section || a.userType !== 'STAFF') throw new NotFoundException('Section not found');
      const date = dateOnly(q.date);
      const session = await this.svc.findSession(tx, q.sectionId, date, q.periodId);
      const records = session ? await tx.attendanceRecord.findMany({ where: { sessionId: session.id } }) : [];
      const byStudent = new Map(records.map((r) => [r.studentId, r]));
      let editable = false;
      let reason: string | null = null;
      if (this.scope.has(a, 'attendance:mark')) {
        try { await this.svc.checkCanMark(tx, a, q.sectionId, q.date, q.periodId); editable = true; } catch (e) { reason = (e as Error).message; }
      }
      const roster = await this.svc.roster(tx, q.sectionId, date);
      return {
        section: { id: section.id, label: `${section.grade.name} ${section.name}` },
        date: isoDate(date), periodId: q.periodId ?? null, marked: Boolean(session), markedAt: session?.updatedAt ?? null,
        editable, notEditableReason: reason,
        students: roster.map((s) => ({ ...s, status: byStudent.get(s.id)?.status ?? null, remark: byStudent.get(s.id)?.remark ?? null })),
      };
    });
  }

  @Put('roll')
  @RequirePermissions('attendance:mark')
  @ApiOperation({ summary: 'Save a roll call. Every student on the roll must be included.' })
  save(@CurrentSchoolActor() a: SchoolActor, @Body() dto: SaveRollDto) {
    return this.db.run(async (tx) => {
      const ctx = await this.svc.checkCanMark(tx, a, dto.sectionId, dto.date, dto.periodId, dto.subjectId);
      const roster = await this.svc.roster(tx, dto.sectionId, ctx.date);
      const onRoll = new Set(roster.map((s) => s.id));
      const given = new Set(dto.entries.map((e) => e.studentId));
      if (given.size !== dto.entries.length) throw new BadRequestException('A student appears more than once');
      const stranger = dto.entries.find((e) => !onRoll.has(e.studentId));
      if (stranger) throw new BadRequestException('Every student must be on this section\'s roll');
      if (given.size !== onRoll.size) throw new BadRequestException(`Mark all ${onRoll.size} students on the roll`);

      const existing = await this.svc.findSession(tx, dto.sectionId, ctx.date, dto.periodId);
      const session = existing
        ? await tx.attendanceSession.update({ where: { id: existing.id }, data: { markedById: a.userId, subjectId: ctx.subjectId } })
        : await tx.attendanceSession.create({ data: { schoolId: a.schoolId, sectionId: dto.sectionId, date: ctx.date, periodId: dto.periodId ?? null, subjectId: ctx.subjectId, markedById: a.userId } });
      const before = existing ? new Map((await tx.attendanceRecord.findMany({ where: { sessionId: session.id } })).map((r) => [r.studentId, r.status])) : new Map();
      await tx.attendanceRecord.deleteMany({ where: { sessionId: session.id } });
      await tx.attendanceRecord.createMany({
        data: dto.entries.map((e) => ({ schoolId: a.schoolId, sessionId: session.id, studentId: e.studentId, status: e.status, remark: e.remark ?? null })),
      });
      const changed = existing ? dto.entries.filter((e) => before.get(e.studentId) !== e.status).map((e) => ({ studentId: e.studentId, from: before.get(e.studentId) ?? null, to: e.status })) : [];
      await this.audit.record(tx, {
        schoolId: a.schoolId, action: existing ? 'attendance.corrected' : 'attendance.marked', entityType: 'attendance_session', entityId: session.id,
        metadata: { sectionId: dto.sectionId, date: dto.date, periodId: dto.periodId ?? null, changed: changed.slice(0, 50) },
      });
      // Tell parents the same day when a child is marked absent (once a day, however many periods).
      if (isoDate(ctx.date) === isoDate(await this.settings.today(a.schoolId))) {
        const absent = dto.entries.filter((e) => e.status === 'ABSENT' && before.get(e.studentId) !== 'ABSENT').map((e) => e.studentId);
        if (absent.length) {
          await this.notifications.notifyFamilies(tx, a.schoolId, absent, { template: 'attendance.absent', params: { date: ctx.date }, link: '/attendance', dedupe: (id) => `absent:${id}:${dto.date}` });
        }
      }
      return { sessionId: session.id, ...tally(dto.entries.map((e) => e.status)) };
    });
  }

  @Get('students/:studentId')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'A student\'s attendance: percentage, monthly and subject-wise breakdown, and history' })
  student(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string, @Query() q: RangeQueryDto) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'attendance:read');
      const today = await this.settings.today(a.schoolId);
      const year = await this.svc.yearRange(tx, studentId, today);
      const from = q.from ? dateOnly(q.from) : year.from;
      const to = q.to ? dateOnly(q.to) : year.to;
      if (from > to) throw new BadRequestException('from must not be after to');
      const cfg = await this.settings.get(a.schoolId);
      const summary = await this.svc.studentSummary(tx, studentId, from, to);
      return { ...summary, shortageThreshold: cfg.attendanceShortagePercent, shortage: summary.overall.percent !== null && summary.overall.percent < cfg.attendanceShortagePercent };
    });
  }

  @Get('sections/:sectionId/report')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Monthly report for a section with attendance-shortage flags' })
  report(@CurrentSchoolActor() a: SchoolActor, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Query() q: MonthQueryDto) {
    return this.db.run(async (tx) => {
      if (a.userType !== 'STAFF') throw new NotFoundException('Section not found');
      const section = await tx.section.findFirst({ where: { AND: [{ id: sectionId }, this.scope.sectionWhere(a, 'attendance:read')] }, select: { id: true, name: true, grade: { select: { name: true } } } });
      if (!section) throw new NotFoundException('Section not found');
      const cfg = await this.settings.get(a.schoolId);
      const today = await this.settings.today(a.schoolId);
      const month = q.month ?? isoDate(today).slice(0, 7);
      const from = dateOnly(`${month}-01`);
      const [y, m] = month.split('-').map(Number);
      const end = new Date(Date.UTC(y, m, 0)); // last day of the month
      const sessions = await tx.attendanceSession.findMany({
        where: { sectionId, periodId: null, date: { gte: from, lte: end } },
        select: { date: true, records: { select: { studentId: true, status: true } } },
        orderBy: { date: 'asc' },
      });
      const roster = await this.svc.roster(tx, sectionId, today);
      const rows = roster.map((s) => {
        const statuses = sessions.map((ss) => ss.records.find((r) => r.studentId === s.id)?.status).filter((x): x is NonNullable<typeof x> => Boolean(x));
        const t = tally(statuses);
        return { student: { id: s.id, firstName: s.firstName, lastName: s.lastName, admissionNumber: s.admissionNumber, rollNumber: s.rollNumber }, ...t, shortage: t.percent !== null && t.percent < cfg.attendanceShortagePercent };
      });
      return {
        section: { id: section.id, label: `${section.grade.name} ${section.name}` }, month, workingDaysMarked: sessions.length,
        shortageThreshold: cfg.attendanceShortagePercent,
        overall: tally(sessions.flatMap((s) => s.records.map((r) => r.status))),
        days: sessions.map((s) => ({ date: isoDate(s.date), ...tally(s.records.map((r) => r.status)) })),
        students: rows,
      };
    });
  }

  @Get('overview')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'School-wide daily attendance on a date, by section (school-wide roles)' })
  overview(@CurrentSchoolActor() a: SchoolActor, @Query() q: DateQueryDto) {
    if (!this.scope.has(a, 'attendance:read', 'ALL')) throw new ForbiddenException('School-wide attendance needs school-wide access');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const date = q.date ? dateOnly(q.date) : today;
      const sections = await tx.section.findMany({
        where: { academicYear: { isCurrent: true } },
        orderBy: [{ grade: { sortOrder: 'asc' } }, { name: 'asc' }],
        select: {
          id: true, name: true, grade: { select: { name: true } },
          classTeacher: { select: { user: { select: { fullName: true } } } },
          _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
          attendanceSessions: { where: { date, periodId: null }, select: { records: { select: { status: true } } } },
        },
      });
      const all: string[] = [];
      const rows = sections.map((s) => {
        const recs = s.attendanceSessions[0]?.records.map((r) => r.status) ?? null;
        if (recs) all.push(...recs);
        return { sectionId: s.id, section: `${s.grade.name} ${s.name}`, classTeacher: s.classTeacher?.user.fullName ?? null, strength: s._count.enrollments, marked: Boolean(recs), ...tally(recs ?? []) };
      });
      const last30 = await tx.attendanceRecord.findMany({
        where: { session: { periodId: null, date: { gte: addDays(today, -30), lte: today } } },
        select: { status: true, session: { select: { date: true } } },
      });
      const trendMap = new Map<string, string[]>();
      for (const r of last30) {
        const d = isoDate(r.session.date);
        trendMap.set(d, [...(trendMap.get(d) ?? []), r.status]);
      }
      return {
        date: isoDate(date), daysBack: daysBetween(date, today),
        overall: tally(all),
        sectionsMarked: rows.filter((r) => r.marked).length,
        sections: rows,
        trend: [...trendMap].sort(([x], [y]) => x.localeCompare(y)).map(([d, s]) => ({ date: d, percent: tally(s).percent })),
      };
    });
  }
}

