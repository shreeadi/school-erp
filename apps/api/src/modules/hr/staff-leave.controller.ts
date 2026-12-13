import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApplyStaffLeaveDto, BalanceQueryDto, CreateLeaveTypeDto, ReviewStaffLeaveDto, StaffLeaveQueryDto, UpdateLeaveTypeDto } from './dto.js';
import { leaveDays, remaining } from './hr-math.js';

const LEAVE_SELECT = {
  id: true, fromDate: true, toDate: true, halfDay: true, days: true, reason: true, status: true, reviewedAt: true, reviewNote: true, createdAt: true,
  leaveType: { select: { id: true, code: true, name: true, isPaid: true } },
  staff: { select: { id: true, employeeCode: true, designation: true, user: { select: { id: true, fullName: true } }, department: { select: { id: true, name: true } } } },
  reviewedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.StaffLeaveRequestSelect;

type LeaveRow = Prisma.StaffLeaveRequestGetPayload<{ select: typeof LEAVE_SELECT }>;

/**
 * Staff leave. Every staff member applies for their own leave against yearly
 * allowances per leave type; HR (or the principal) approves. Nobody decides
 * their own application.
 */
@ApiTags('HR: staff leave')
@ApiCookieAuth()
@Controller('hr')
export class StaffLeaveController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  // ───────── Leave types ─────────
  @Get('leave-types')
  @ApiOperation({ summary: 'Leave types and their yearly allowance' })
  leaveTypes(@CurrentSchoolActor() a: SchoolActor) {
    if (!this.scope.has(a, 'hr.leave:read') && !this.scope.has(a, 'hr.leave:apply')) throw new ForbiddenException('Staff leave is for staff');
    return this.db.run((tx) => tx.staffLeaveType.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }));
  }

  @Post('leave-types')
  @RequirePermissions('hr.leave:approve')
  createLeaveType(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateLeaveTypeDto) {
    this.scope.requireAll(a, 'hr.leave:approve');
    return this.db.run(async (tx) => {
      const t = await guardPrisma(tx.staffLeaveType.create({ data: { schoolId: a.schoolId, code: dto.code.toUpperCase(), name: dto.name, annualDays: dto.annualDays ?? null, isPaid: dto.isPaid ?? true } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'hr.leave_type_created', entityType: 'staff_leave_type', entityId: t.id });
      return t;
    });
  }

  @Patch('leave-types/:id')
  @RequirePermissions('hr.leave:approve')
  updateLeaveType(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeaveTypeDto) {
    this.scope.requireAll(a, 'hr.leave:approve');
    return this.db.run(async (tx) => {
      const t = await guardPrisma(tx.staffLeaveType.update({ where: { id }, data: dto }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'hr.leave_type_updated', entityType: 'staff_leave_type', entityId: id, metadata: { ...dto } });
      return t;
    });
  }

  // ───────── Balances ─────────
  @Get('leave/balance')
  @ApiOperation({ summary: 'Allowance, approved, pending and remaining days per leave type this academic year' })
  balance(@CurrentSchoolActor() a: SchoolActor, @Query() q: BalanceQueryDto) {
    return this.db.run(async (tx) => {
      const staffId = await this.visibleStaff(tx, a, q.staffId);
      return this.balances(tx, staffId);
    });
  }

  // ───────── Applications ─────────
  @Get('leave')
  @RequirePermissions('hr.leave:read')
  @ApiOperation({ summary: 'Leave applications: your own, or everyone\'s for HR and the principal' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: StaffLeaveQueryDto) {
    return this.db.run(async (tx) => {
      const mine = q.mine === 'true';
      const rows = await tx.staffLeaveRequest.findMany({
        where: {
          AND: [
            { staff: mine ? { id: a.staffId ?? '00000000-0000-0000-0000-000000000000' } : this.scope.staffWhere(a, 'hr.leave:read') },
            q.status ? { status: q.status } : {},
            q.staffId ? { staffId: q.staffId } : {},
          ],
        },
        select: LEAVE_SELECT, orderBy: [{ status: 'asc' }, { fromDate: 'desc' }], take: 300,
      });
      const today = await this.settings.today(a.schoolId);
      return rows.map((r) => this.present(a, r, today));
    });
  }

  @Post('leave')
  @RequirePermissions('hr.leave:apply')
  @ApiOperation({ summary: 'Apply for leave (up to 30 days back and 180 days ahead)' })
  apply(@CurrentSchoolActor() a: SchoolActor, @Body() dto: ApplyStaffLeaveDto) {
    return this.db.run(async (tx) => {
      let staffId = a.staffId;
      if (dto.staffId && dto.staffId !== a.staffId) {
        if (!this.scope.has(a, 'hr.leave:apply', 'ALL')) throw new ForbiddenException('You can apply only for your own leave');
        staffId = dto.staffId;
      }
      if (!staffId) throw new ForbiddenException('Only staff members have leave');
      const staff = await tx.staffProfile.findUnique({ where: { id: staffId }, select: { id: true, isActive: true } });
      if (!staff || !staff.isActive) throw new NotFoundException('Staff member not found');
      const type = await tx.staffLeaveType.findUnique({ where: { id: dto.leaveTypeId } });
      if (!type || !type.isActive) throw new NotFoundException('Leave type not found');

      const [from, to] = [dateOnly(dto.fromDate), dateOnly(dto.toDate)];
      const halfDay = dto.halfDay ?? false;
      const s = await this.settings.get(a.schoolId);
      const today = await this.settings.today(a.schoolId);
      if (from > to) throw new BadRequestException('The leave must end on or after its first day');
      if (halfDay && from.getTime() !== to.getTime()) throw new BadRequestException('A half day is a single day');
      if (from < addDays(today, -30)) throw new BadRequestException('Leave can be recorded at most 30 days after it was taken');
      if (to > addDays(today, 180)) throw new BadRequestException('Leave can be applied for at most 180 days ahead');
      const days = leaveDays(from, to, halfDay, s.workingDays);
      if (days === 0) throw new BadRequestException('These dates have no working days');

      // Serialise applications per staff member so two at once cannot both pass the overlap and allowance checks.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`staff-leave:${staffId}`}))`;
      const overlap = await tx.staffLeaveRequest.count({ where: { staffId, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: to }, toDate: { gte: from } } });
      if (overlap) throw new ConflictException('You already have leave covering some of these days');
      if (type.annualDays !== null) {
        const bal = (await this.balances(tx, staffId)).find((b) => b.leaveType.id === type.id)!;
        if (bal.remaining !== null && days > bal.remaining) {
          throw new ConflictException(`Only ${bal.remaining} day${bal.remaining === 1 ? '' : 's'} of ${type.name} left this year (pending applications count)`);
        }
      }
      const row = await tx.staffLeaveRequest.create({
        data: { schoolId: a.schoolId, staffId, leaveTypeId: type.id, fromDate: from, toDate: to, halfDay, days, reason: dto.reason },
        select: LEAVE_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'hr.leave_applied', entityType: 'staff_leave', entityId: row.id, metadata: { staffId, days } });
      return this.present(a, row, today);
    });
  }

  @Post('leave/:id/review')
  @RequirePermissions('hr.leave:approve')
  @ApiOperation({ summary: 'Approve or reject a pending application (HR or principal; never your own)' })
  review(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewStaffLeaveDto) {
    this.scope.requireAll(a, 'hr.leave:approve');
    return this.db.run(async (tx) => {
      const row = await tx.staffLeaveRequest.findUnique({ where: { id }, include: { leaveType: true } });
      if (!row) throw new NotFoundException('Leave application not found');
      if (row.staffId === a.staffId) throw new ForbiddenException('Someone else must decide your own leave');
      if (row.status !== 'PENDING') throw new ConflictException('This application has already been decided');
      const updated = await tx.staffLeaveRequest.update({
        where: { id }, data: { status: dto.decision, reviewNote: dto.note ?? null, reviewedById: a.userId, reviewedAt: new Date() }, select: LEAVE_SELECT,
      });
      if (dto.decision === 'APPROVED') {
        // Days already marked absent in the range become leave.
        await tx.staffAttendance.updateMany({
          where: { staffId: row.staffId, date: { gte: row.fromDate, lte: row.toDate }, status: 'ABSENT' },
          data: { status: 'ON_LEAVE', note: `${row.leaveType.name} (approved)` },
        });
      }
      await this.audit.record(tx, { schoolId: a.schoolId, action: `hr.leave_${dto.decision.toLowerCase()}`, entityType: 'staff_leave', entityId: id });
      const staff = await tx.staffProfile.findUniqueOrThrow({ where: { id: row.staffId }, select: { userId: true } });
      await this.notifications.notify(tx, a.schoolId, {
        userIds: [staff.userId], template: dto.decision === 'APPROVED' ? 'leave.staff_approved' : 'leave.staff_rejected',
        params: { type: row.leaveType.name, from: row.fromDate, to: row.toDate, note: dto.note ?? '' }, link: '/hr', dedupeKey: `staff-leave:${id}`,
      });
      return this.present(a, updated, await this.settings.today(a.schoolId));
    });
  }

  @Post('leave/:id/cancel')
  @RequirePermissions('hr.leave:apply')
  @ApiOperation({ summary: 'Withdraw your application: any time while pending, or before it starts once approved' })
  cancel(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const row = await tx.staffLeaveRequest.findFirst({ where: { id, staff: this.scope.staffWhere(a, 'hr.leave:apply') } });
      if (!row || (row.staffId !== a.staffId && !this.scope.has(a, 'hr.leave:apply', 'ALL'))) throw new NotFoundException('Leave application not found');
      const today = await this.settings.today(a.schoolId);
      if (row.status === 'APPROVED' && row.fromDate <= today) throw new ConflictException('Leave that has started cannot be withdrawn; ask HR');
      if (row.status !== 'PENDING' && row.status !== 'APPROVED') throw new ConflictException('This application is already closed');
      const updated = await tx.staffLeaveRequest.update({ where: { id }, data: { status: 'CANCELLED' }, select: LEAVE_SELECT });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'hr.leave_cancelled', entityType: 'staff_leave', entityId: id });
      return this.present(a, updated, today);
    });
  }

  // ───────── Helpers ─────────
  private present(a: SchoolActor, r: LeaveRow, today: Date) {
    const own = r.staff.id === a.staffId;
    return {
      ...r,
      days: Number(r.days),
      canReview: r.status === 'PENDING' && !own && this.scope.has(a, 'hr.leave:approve', 'ALL'),
      canCancel: (own || this.scope.has(a, 'hr.leave:apply', 'ALL')) && (r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDate > today)),
    };
  }

  /** The staff member whose data the caller asked for: themselves by default, or one they may see. */
  private async visibleStaff(tx: Tx, a: SchoolActor, staffId?: string): Promise<string> {
    if (!staffId || staffId === a.staffId) {
      if (!a.staffId) throw new ForbiddenException('Only staff members have leave');
      if (!this.scope.has(a, 'hr.leave:read') && !this.scope.has(a, 'hr.leave:apply')) throw new ForbiddenException('Staff leave is not available to you');
      return a.staffId;
    }
    const found = await tx.staffProfile.findFirst({ where: { AND: [{ id: staffId }, this.scope.staffWhere(a, 'hr.leave:read')] }, select: { id: true } });
    if (!found) throw new NotFoundException('Staff member not found');
    return found.id;
  }

  /** Allowance use per leave type for the current academic year (calendar year if none is set). */
  async balances(tx: Tx, staffId: string) {
    const year = await tx.academicYear.findFirst({ where: { isCurrent: true }, select: { startDate: true, endDate: true, name: true } });
    const now = new Date();
    const start = year?.startDate ?? new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const end = year?.endDate ?? new Date(Date.UTC(now.getUTCFullYear(), 11, 31));
    const [types, used] = [
      await tx.staffLeaveType.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      await tx.staffLeaveRequest.groupBy({
        by: ['leaveTypeId', 'status'], where: { staffId, status: { in: ['APPROVED', 'PENDING'] }, fromDate: { gte: start, lte: end } }, _sum: { days: true },
      }),
    ];
    const sum = (typeId: string, status: string) => Number(used.find((u) => u.leaveTypeId === typeId && u.status === status)?._sum.days ?? 0);
    return types.map((t) => {
      const allowance = { annualDays: t.annualDays === null ? null : Number(t.annualDays), approved: sum(t.id, 'APPROVED'), pending: sum(t.id, 'PENDING') };
      return { leaveType: { id: t.id, code: t.code, name: t.name, isPaid: t.isPaid }, ...allowance, remaining: remaining(allowance), year: year?.name ?? String(now.getUTCFullYear()) };
    });
  }
}
