import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly, isoDate, isoWeekday } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DateQueryDto, MarkStaffAttendanceDto, MonthQueryDto } from './dto.js';

function monthRange(month: string | undefined, today: Date): [Date, Date] {
  const m = month ?? isoDate(today).slice(0, 7);
  const start = dateOnly(`${m}-01`);
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return [start, addDays(next, -1)];
}

/**
 * Daily staff attendance, kept by HR. Staff on approved leave are shown as
 * such on the roll and default to ON_LEAVE. Each staff member can see their own month.
 */
@ApiTags('HR: staff attendance')
@ApiCookieAuth()
@Controller('hr/attendance')
export class StaffAttendanceController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('hr.attendance:read')
  @ApiOperation({ summary: 'The staff roll for a day: every active staff member, their mark and any approved leave' })
  roll(@CurrentSchoolActor() a: SchoolActor, @Query() q: DateQueryDto) {
    this.scope.requireAll(a, 'hr.attendance:read');
    return this.db.run(async (tx) => {
      const date = q.date ? dateOnly(q.date) : await this.settings.today(a.schoolId);
      const s = await this.settings.get(a.schoolId);
      const staff = await tx.staffProfile.findMany({
        where: { isActive: true },
        select: {
          id: true, employeeCode: true, designation: true, staffType: true,
          user: { select: { fullName: true } }, department: { select: { name: true } },
          attendance: { where: { date }, select: { status: true, note: true } },
          leaveRequests: { where: { status: 'APPROVED', fromDate: { lte: date }, toDate: { gte: date } }, select: { halfDay: true, leaveType: { select: { name: true } } } },
        },
        orderBy: { user: { fullName: 'asc' } },
      });
      const rows = staff.map((p) => ({
        staffId: p.id, employeeCode: p.employeeCode, name: p.user.fullName, designation: p.designation, staffType: p.staffType, department: p.department?.name ?? null,
        status: p.attendance[0]?.status ?? null, note: p.attendance[0]?.note ?? null,
        leave: p.leaveRequests[0] ? { type: p.leaveRequests[0].leaveType.name, halfDay: p.leaveRequests[0].halfDay } : null,
      }));
      const count = (st: string) => rows.filter((r) => r.status === st).length;
      return {
        date: isoDate(date), workingDay: s.workingDays.includes(isoWeekday(date)), marked: rows.filter((r) => r.status).length,
        summary: { total: rows.length, present: count('PRESENT'), absent: count('ABSENT'), halfDay: count('HALF_DAY'), onLeave: count('ON_LEAVE') },
        rows,
      };
    });
  }

  @Put()
  @RequirePermissions('hr.attendance:mark')
  @ApiOperation({ summary: 'Mark or correct staff attendance for a day (today or within the current academic year)' })
  mark(@CurrentSchoolActor() a: SchoolActor, @Body() dto: MarkStaffAttendanceDto) {
    this.scope.requireAll(a, 'hr.attendance:mark');
    return this.db.run(async (tx) => {
      const date = dateOnly(dto.date);
      const today = await this.settings.today(a.schoolId);
      if (date > today) throw new BadRequestException('Attendance cannot be marked for a future date');
      if (date < addDays(today, -366)) throw new BadRequestException('That date is too far back');
      const ids = [...new Set(dto.entries.map((e) => e.staffId))];
      if (ids.length !== dto.entries.length) throw new BadRequestException('Each staff member can appear once');
      const found = await tx.staffProfile.count({ where: { id: { in: ids }, isActive: true } });
      if (found !== ids.length) throw new NotFoundException('Some staff members were not found');
      for (const e of dto.entries) {
        await tx.staffAttendance.upsert({
          where: { staffId_date: { staffId: e.staffId, date } },
          create: { schoolId: a.schoolId, staffId: e.staffId, date, status: e.status, note: e.note ?? null, markedById: a.userId },
          update: { status: e.status, note: e.note ?? null, markedById: a.userId },
        });
      }
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'hr.attendance_marked', entityType: 'staff_attendance', metadata: { date: dto.date, count: ids.length } });
      return { date: dto.date, saved: ids.length };
    });
  }

  @Get('month')
  @RequirePermissions('hr.attendance:read')
  @ApiOperation({ summary: 'One staff member\'s attendance for a month (your own by default)' })
  month(@CurrentSchoolActor() a: SchoolActor, @Query() q: MonthQueryDto) {
    return this.db.run(async (tx) => {
      const staffId = q.staffId ?? a.staffId;
      if (!staffId) throw new ForbiddenException('Only staff members have attendance');
      const visible = await tx.staffProfile.findFirst({ where: { AND: [{ id: staffId }, this.scope.staffWhere(a, 'hr.attendance:read')] }, select: { id: true, user: { select: { fullName: true } } } });
      if (!visible) throw new NotFoundException('Staff member not found');
      const [from, to] = monthRange(q.month, await this.settings.today(a.schoolId));
      const days = await tx.staffAttendance.findMany({ where: { staffId, date: { gte: from, lte: to } }, select: { date: true, status: true, note: true }, orderBy: { date: 'asc' } });
      const count = (st: string) => days.filter((d) => d.status === st).length;
      const present = count('PRESENT') + count('HALF_DAY') * 0.5;
      const counted = days.filter((d) => d.status !== 'ON_LEAVE').length;
      return {
        staffId, name: visible.user.fullName, month: isoDate(from).slice(0, 7),
        summary: { present: count('PRESENT'), absent: count('ABSENT'), halfDay: count('HALF_DAY'), onLeave: count('ON_LEAVE'), percent: counted ? Math.round((present / counted) * 1000) / 10 : null },
        days: days.map((d) => ({ ...d, date: isoDate(d.date) })),
      };
    });
  }

  @Get('report')
  @RequirePermissions('hr.attendance:read')
  @ApiOperation({ summary: 'Monthly report: days present, absent, half days and leave for every staff member' })
  report(@CurrentSchoolActor() a: SchoolActor, @Query() q: MonthQueryDto) {
    this.scope.requireAll(a, 'hr.attendance:read');
    return this.db.run(async (tx) => {
      const [from, to] = monthRange(q.month, await this.settings.today(a.schoolId));
      const [staff, groups] = [
        await tx.staffProfile.findMany({ where: { isActive: true }, select: { id: true, employeeCode: true, designation: true, user: { select: { fullName: true } } }, orderBy: { user: { fullName: 'asc' } } }),
        await tx.staffAttendance.groupBy({ by: ['staffId', 'status'], where: { date: { gte: from, lte: to } }, _count: { _all: true } }),
      ];
      const n = (id: string, st: string) => groups.find((g) => g.staffId === id && g.status === st)?._count._all ?? 0;
      return {
        month: isoDate(from).slice(0, 7),
        rows: staff.map((p) => ({ staffId: p.id, employeeCode: p.employeeCode, name: p.user.fullName, designation: p.designation, present: n(p.id, 'PRESENT'), absent: n(p.id, 'ABSENT'), halfDay: n(p.id, 'HALF_DAY'), onLeave: n(p.id, 'ON_LEAVE') })),
      };
    });
  }
}
