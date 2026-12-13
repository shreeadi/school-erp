import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CreatePeriodDto, SetSlotDto, UpdatePeriodDto } from './dto.js';

export const ENTRY_SELECT = {
  id: true, dayOfWeek: true, periodId: true, room: true,
  subject: { select: { id: true, name: true, code: true } },
  staff: { select: { id: true, user: { select: { fullName: true } } } },
  section: { select: { id: true, name: true, room: true, grade: { select: { id: true, name: true } } } },
} as const;

@ApiTags('Timetable')
@ApiCookieAuth()
@Controller('timetable')
export class TimetableController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly audit: AuditService) {}

  // ───────── Bell schedule ─────────
  @Get('periods')
  @RequirePermissions('timetable:read')
  periods() {
    return this.db.run((tx) => tx.period.findMany({ orderBy: { sortOrder: 'asc' } }));
  }

  @Post('periods')
  @RequirePermissions('timetable:manage')
  createPeriod(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreatePeriodDto) {
    this.scope.requireAll(a, 'timetable:manage');
    if (dto.startTime >= dto.endTime) throw new BadRequestException('startTime must be before endTime');
    return this.db.run(async (tx) => {
      const p = await guardPrisma(tx.period.create({ data: { schoolId: a.schoolId, ...dto } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'period.created', entityType: 'period', entityId: p.id });
      return p;
    });
  }

  @Patch('periods/:id')
  @RequirePermissions('timetable:manage')
  updatePeriod(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePeriodDto) {
    this.scope.requireAll(a, 'timetable:manage');
    return this.db.run(async (tx) => {
      const cur = await tx.period.findUnique({ where: { id } });
      if (!cur) throw new NotFoundException('Period not found');
      if ((dto.startTime ?? cur.startTime) >= (dto.endTime ?? cur.endTime)) throw new BadRequestException('startTime must be before endTime');
      if (dto.isBreak && (await tx.timetableEntry.count({ where: { periodId: id } }))) throw new ConflictException('Clear the classes in this period before making it a break');
      const p = await tx.period.update({ where: { id }, data: dto });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'period.updated', entityType: 'period', entityId: id });
      return p;
    });
  }

  @Delete('periods/:id')
  @HttpCode(204)
  @RequirePermissions('timetable:manage')
  async deletePeriod(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'timetable:manage');
    await this.db.run(async (tx) => {
      const used = await tx.timetableEntry.count({ where: { periodId: id } }) + await tx.attendanceSession.count({ where: { periodId: id } });
      if (used) throw new ConflictException('This period is used by timetables or attendance records');
      await guardPrisma(tx.period.delete({ where: { id } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'period.deleted', entityType: 'period', entityId: id });
    });
  }

  // ───────── Timetables ─────────
  @Get('sections/:sectionId')
  @RequirePermissions('timetable:read')
  @ApiOperation({ summary: 'Weekly timetable of a section (students: own section; parents: children\'s sections)' })
  section(@CurrentSchoolActor() a: SchoolActor, @Param('sectionId', ParseUUIDPipe) sectionId: string) {
    return this.db.run(async (tx) => {
      const section = await tx.section.findFirst({
        where: { AND: [{ id: sectionId }, this.scope.sectionWhere(a, 'timetable:read')] },
        select: { id: true, name: true, room: true, grade: { select: { id: true, name: true } }, academicYearId: true, classTeacher: { select: { id: true, user: { select: { fullName: true } } } } },
      });
      if (!section) throw new NotFoundException('Section not found');
      const [periods, entries] = [
        await tx.period.findMany({ orderBy: { sortOrder: 'asc' } }),
        await tx.timetableEntry.findMany({ where: { sectionId }, select: ENTRY_SELECT, orderBy: [{ dayOfWeek: 'asc' }] }),
      ];
      return { section, periods, entries };
    });
  }

  @Get('students/:studentId')
  @RequirePermissions('timetable:read')
  @ApiOperation({ summary: 'Timetable of a student\'s current section' })
  student(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'timetable:read');
      const enr = await this.scope.currentEnrollment(tx, studentId);
      if (!enr) return { section: null, periods: [], entries: [] };
      return {
        section: enr.section,
        periods: await tx.period.findMany({ orderBy: { sortOrder: 'asc' } }),
        entries: await tx.timetableEntry.findMany({ where: { sectionId: enr.sectionId }, select: ENTRY_SELECT }),
      };
    });
  }

  @Get('staff/me')
  @RequirePermissions('timetable:read')
  @ApiOperation({ summary: 'The signed-in teacher\'s weekly timetable' })
  mine(@CurrentSchoolActor() a: SchoolActor) {
    if (!a.staffId) throw new ForbiddenException('Only staff have a teaching timetable');
    const staffId = a.staffId;
    return this.db.run(async (tx) => ({
      periods: await tx.period.findMany({ orderBy: { sortOrder: 'asc' } }),
      entries: await tx.timetableEntry.findMany({ where: { staffId, academicYear: { isCurrent: true } }, select: ENTRY_SELECT }),
    }));
  }

  @Put('sections/:sectionId/slots')
  @RequirePermissions('timetable:manage')
  @ApiOperation({ summary: 'Set or clear one cell of a section\'s timetable. Refuses teacher and room clashes.' })
  setSlot(@CurrentSchoolActor() a: SchoolActor, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Body() dto: SetSlotDto) {
    this.scope.requireAll(a, 'timetable:manage');
    return this.db.run(async (tx) => {
      const section = await tx.section.findUnique({ where: { id: sectionId } });
      if (!section) throw new NotFoundException('Section not found');
      const period = await tx.period.findUnique({ where: { id: dto.periodId } });
      if (!period) throw new NotFoundException('Period not found');
      const key = { sectionId_dayOfWeek_periodId: { sectionId, dayOfWeek: dto.dayOfWeek, periodId: dto.periodId } };

      if (dto.subjectId === null) {
        await tx.timetableEntry.deleteMany({ where: key.sectionId_dayOfWeek_periodId });
        await this.audit.record(tx, { schoolId: a.schoolId, action: 'timetable.slot_cleared', entityType: 'section', entityId: sectionId, metadata: { dayOfWeek: dto.dayOfWeek, periodId: dto.periodId } });
        return null;
      }
      if (period.isBreak) throw new BadRequestException('Classes cannot be scheduled in a break');
      const inCurriculum = await tx.gradeSubject.count({ where: { gradeId: section.gradeId, academicYearId: section.academicYearId, subjectId: dto.subjectId } });
      if (!inCurriculum) throw new BadRequestException('This subject is not in the class curriculum for the year');
      const staffId = dto.staffId === undefined ? await this.defaultTeacher(tx, sectionId, section.academicYearId, dto.subjectId) : dto.staffId;
      if (staffId) {
        const staff = await tx.staffProfile.findUnique({ where: { id: staffId } });
        if (!staff || !staff.isActive || staff.staffType !== 'TEACHING') throw new BadRequestException('The teacher must be active teaching staff');
        const clash = await tx.timetableEntry.findFirst({
          where: { staffId, dayOfWeek: dto.dayOfWeek, periodId: dto.periodId, academicYearId: section.academicYearId, sectionId: { not: sectionId } },
          select: { section: { select: { name: true, grade: { select: { name: true } } } } },
        });
        if (clash) throw new ConflictException(`This teacher already has ${clash.section.grade.name} ${clash.section.name} in that period`);
      }
      if (dto.room) {
        const roomClash = await tx.timetableEntry.findFirst({
          where: { room: { equals: dto.room.trim(), mode: 'insensitive' }, dayOfWeek: dto.dayOfWeek, periodId: dto.periodId, academicYearId: section.academicYearId, sectionId: { not: sectionId } },
          select: { section: { select: { name: true, grade: { select: { name: true } } } } },
        });
        if (roomClash) throw new ConflictException(`${dto.room} is already taken by ${roomClash.section.grade.name} ${roomClash.section.name} in that period`);
      }
      const data = { subjectId: dto.subjectId, staffId, room: dto.room?.trim() ?? null };
      const entry = await tx.timetableEntry.upsert({
        where: key,
        create: { schoolId: a.schoolId, academicYearId: section.academicYearId, sectionId, dayOfWeek: dto.dayOfWeek, periodId: dto.periodId, ...data },
        update: data,
        select: ENTRY_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'timetable.slot_set', entityType: 'section', entityId: sectionId, metadata: { dayOfWeek: dto.dayOfWeek, periodId: dto.periodId, subjectId: dto.subjectId, staffId } });
      return entry;
    });
  }

  private async defaultTeacher(tx: Tx, sectionId: string, academicYearId: string, subjectId: string) {
    const ta = await tx.teachingAssignment.findFirst({ where: { sectionId, subjectId, academicYearId }, select: { staffId: true } });
    return ta?.staffId ?? null;
  }
}
