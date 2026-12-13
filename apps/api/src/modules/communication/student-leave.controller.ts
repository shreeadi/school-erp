import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly, daysBetween } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApplyLeaveDto, LeaveQueryDto, ReviewLeaveDto } from './dto.js';

const LEAVE_SELECT = {
  id: true, fromDate: true, toDate: true, reason: true, status: true, reviewedAt: true, reviewNote: true, createdAt: true,
  student: {
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true,
      enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { section: { select: { id: true, name: true, classTeacherId: true, grade: { select: { name: true } } } } } },
    },
  },
  requestedBy: { select: { id: true, fullName: true } },
  reviewedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.StudentLeaveRequestSelect;

@ApiTags('Student leave')
@ApiCookieAuth()
@Controller('student-leave')
export class StudentLeaveController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermissions('student_leave:read')
  @ApiOperation({ summary: 'Leave applications: parents see their children\'s, teachers their classes\', the office everyone\'s' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: LeaveQueryDto) {
    return this.db.run(async (tx) => {
      const rows = await tx.studentLeaveRequest.findMany({
        where: { AND: [{ student: this.scope.studentWhere(a, 'student_leave:read') }, q.status ? { status: q.status } : {}, q.studentId ? { studentId: q.studentId } : {}] },
        select: LEAVE_SELECT, orderBy: [{ status: 'asc' }, { fromDate: 'desc' }], take: 200,
      });
      const all = this.scope.has(a, 'student_leave:review', 'ALL');
      return rows.map((r) => ({
        ...r,
        section: r.student.enrollments[0]?.section ? { id: r.student.enrollments[0].section.id, label: `${r.student.enrollments[0].section.grade.name} ${r.student.enrollments[0].section.name}` } : null,
        canReview: r.status === 'PENDING' && (all || (this.scope.has(a, 'student_leave:review', 'ASSIGNED') && r.student.enrollments[0]?.section.classTeacherId === a.staffId && Boolean(a.staffId))),
        canCancel: r.status === 'PENDING' && r.requestedBy.id === a.userId,
        days: daysBetween(r.fromDate, r.toDate) + 1,
      }));
    });
  }

  @Post()
  @RequirePermissions('student_leave:apply')
  @ApiOperation({ summary: 'Apply for leave for your child (up to 7 days back, 60 days ahead)' })
  apply(@CurrentSchoolActor() a: SchoolActor, @Body() dto: ApplyLeaveDto) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, dto.studentId, 'student_leave:apply');
      const [from, to] = [dateOnly(dto.fromDate), dateOnly(dto.toDate)];
      const today = await this.settings.today(a.schoolId);
      if (from > to) throw new BadRequestException('The leave must end on or after its first day');
      if (from < addDays(today, -7)) throw new BadRequestException('Leave can be applied for at most 7 days after the absence');
      if (to > addDays(today, 60)) throw new BadRequestException('Leave can be applied for at most 60 days ahead');
      if (daysBetween(from, to) > 30) throw new BadRequestException('A single application can cover at most 31 days');
      const overlap = await tx.studentLeaveRequest.count({ where: { studentId: dto.studentId, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: to }, toDate: { gte: from } } });
      if (overlap) throw new ConflictException('There is already an application covering some of these days');
      const row = await tx.studentLeaveRequest.create({
        data: { schoolId: a.schoolId, studentId: dto.studentId, fromDate: from, toDate: to, reason: dto.reason, requestedById: a.userId },
        select: LEAVE_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'student_leave.applied', entityType: 'student_leave', entityId: row.id, metadata: { studentId: dto.studentId } });
      return row;
    });
  }

  @Post(':id/review')
  @RequirePermissions('student_leave:review')
  @ApiOperation({ summary: 'Approve or reject a pending application (class teacher or school office)' })
  review(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewLeaveDto) {
    return this.db.run(async (tx) => {
      const row = await tx.studentLeaveRequest.findFirst({ where: { AND: [{ id }, { student: this.scope.studentWhere(a, 'student_leave:review') }] } });
      if (!row) throw new NotFoundException('Leave application not found');
      if (row.status !== 'PENDING') throw new ConflictException('This application has already been decided');
      if (!this.scope.has(a, 'student_leave:review', 'ALL')) {
        const enr = await this.scope.currentEnrollment(tx, row.studentId);
        if (!enr || enr.section.classTeacherId !== a.staffId || !a.staffId) throw new ForbiddenException('Only the class teacher can decide this application');
      }
      const updated = await tx.studentLeaveRequest.update({
        where: { id }, data: { status: dto.decision, reviewNote: dto.note ?? null, reviewedById: a.userId, reviewedAt: new Date() }, select: LEAVE_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: `student_leave.${dto.decision.toLowerCase()}`, entityType: 'student_leave', entityId: id });
      await this.notifications.notifyFamilies(tx, a.schoolId, [row.studentId], {
        template: dto.decision === 'APPROVED' ? 'leave.student_approved' : 'leave.student_rejected',
        params: { from: row.fromDate, to: row.toDate, note: dto.note ?? '' }, link: '/leave', dedupe: () => `student-leave:${id}`, except: a.userId,
      });
      return updated;
    });
  }

  @Post(':id/cancel')
  @RequirePermissions('student_leave:apply')
  cancel(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const row = await tx.studentLeaveRequest.findFirst({ where: { id, requestedById: a.userId } });
      if (!row) throw new NotFoundException('Leave application not found');
      if (row.status !== 'PENDING') throw new ConflictException('Only pending applications can be cancelled');
      const updated = await tx.studentLeaveRequest.update({ where: { id }, data: { status: 'CANCELLED' }, select: LEAVE_SELECT });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'student_leave.cancelled', entityType: 'student_leave', entityId: id });
      return updated;
    });
  }
}
