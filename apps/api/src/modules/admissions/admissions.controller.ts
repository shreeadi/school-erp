import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentSchoolActor, Public, RequirePermissions } from '../../common/decorators.js';
import { dateOnly } from '../../common/dates.js';
import { paged } from '../../common/pagination.js';
import type { SchoolActor } from '../../common/request-context.js';
import { loadConfig } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AdmissionStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantDb, inSequence, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { StudentsService } from '../people/students.service.js';
import { OPEN, ageOn, applicationNumber, canMove } from './admissions-flow.js';
import { AdmitApplicationDto, ApplicationQueryDto, CreateApplicationDto, EnquiryDto, MoveDto, UpdateApplicationDto } from './dto.js';

const APP_SELECT = {
  id: true, applicationNumber: true, firstName: true, lastName: true, dateOfBirth: true, gender: true, previousSchool: true,
  guardianName: true, guardianRelation: true, guardianPhone: true, guardianEmail: true, address: true, notes: true,
  source: true, status: true, interviewAt: true, decisionNote: true, createdAt: true, updatedAt: true,
  academicYear: { select: { id: true, name: true, startDate: true } },
  grade: { select: { id: true, name: true } },
  student: { select: { id: true, admissionNumber: true } },
} satisfies Prisma.AdmissionApplicationSelect;

const SCHOOL_CODE = /^[A-Za-z0-9_-]{2,16}$/;

/** Shared rules for creating an application, from the office or the public form. */
async function checkTarget(tx: Tx, academicYearId: string, gradeId: string, dateOfBirth: Date) {
  const [year, grade] = [
    await tx.academicYear.findUnique({ where: { id: academicYearId }, select: { id: true, startDate: true, endDate: true } }),
    await tx.grade.findUnique({ where: { id: gradeId }, select: { id: true } }),
  ];
  if (!year || !grade) throw new NotFoundException('That class or academic year is not open for admission');
  const age = ageOn(dateOfBirth, year.startDate);
  if (age < 2 || age > 20) throw new BadRequestException('Please check the date of birth');
  if (year.endDate < new Date()) throw new BadRequestException('That academic year has ended');
}

async function nextNumber(tx: Tx, schoolId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`admission-app:${schoolId}`}))`;
  const year = new Date().getUTCFullYear();
  const last = await tx.admissionApplication.findFirst({ where: { applicationNumber: { startsWith: `ADM-${year}-` } }, orderBy: { applicationNumber: 'desc' }, select: { applicationNumber: true } });
  return applicationNumber(year, last ? Number.parseInt(last.applicationNumber.slice(9), 10) + 1 : 1);
}

/** An open application for the same child (name and date of birth) and guardian phone, if any. */
function findDuplicate(tx: Tx, dto: EnquiryDto) {
  return tx.admissionApplication.findFirst({
    where: {
      academicYearId: dto.academicYearId, status: { in: OPEN }, dateOfBirth: dateOnly(dto.dateOfBirth), guardianPhone: dto.guardianPhone,
      firstName: { equals: dto.firstName, mode: 'insensitive' },
    },
    select: { id: true, applicationNumber: true },
  });
}

/**
 * The public admission enquiry form. No session: the school comes from its
 * code in the URL, and the form works only when the school has turned on
 * online admissions. It reveals nothing beyond the classes open for admission.
 */
@ApiTags('Admissions: public form')
@Controller('admissions/public')
export class PublicAdmissionsController {
  constructor(private readonly prisma: PrismaService, private readonly db: TenantDb, private readonly settings: SchoolSettingsService, private readonly audit: AuditService) {}

  private async school(code: string) {
    if (!SCHOOL_CODE.test(code)) throw new NotFoundException('School not found');
    const school = await this.prisma.school.findUnique({ where: { code: code.toUpperCase() }, select: { id: true, name: true, city: true, status: true } });
    if (!school || school.status !== 'ACTIVE') throw new NotFoundException('School not found');
    if (!(await this.settings.onlineAdmissions(school.id))) throw new NotFoundException('This school is not taking enquiries online');
    return school;
  }

  @Get(':schoolCode')
  @Public()
  @ApiOperation({ summary: 'What the enquiry form needs: the school name, and the years and classes open for admission' })
  async form(@Param('schoolCode') code: string) {
    const school = await this.school(code);
    return this.db.runFor(school.id, async (tx) => {
      const today = await this.settings.today(school.id);
      const years = await tx.academicYear.findMany({ where: { endDate: { gte: today } }, select: { id: true, name: true, isCurrent: true }, orderBy: { startDate: 'asc' } });
      const grades = await tx.grade.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } });
      return { school: { name: school.name, city: school.city }, years, grades };
    });
  }

  @Post(':schoolCode/enquiries')
  @Public()
  @HttpCode(201)
  @Throttle({ default: { limit: () => loadConfig().publicFormRateLimitPerMinute, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send an admission enquiry. Sending the same child twice returns the first enquiry.' })
  async enquire(@Param('schoolCode') code: string, @Body() dto: EnquiryDto) {
    const school = await this.school(code);
    return this.db.runFor(school.id, async (tx) => {
      const dob = dateOnly(dto.dateOfBirth);
      await checkTarget(tx, dto.academicYearId, dto.gradeId, dob);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`admission-dup:${school.id}`}))`;
      const dup = await findDuplicate(tx, dto);
      if (dup) return { applicationNumber: dup.applicationNumber, school: school.name, alreadyReceived: true };
      const row = await tx.admissionApplication.create({
        data: { schoolId: school.id, applicationNumber: await nextNumber(tx, school.id), ...dto, dateOfBirth: dob, source: 'ONLINE', status: 'ENQUIRY' },
        select: { id: true, applicationNumber: true },
      });
      await this.audit.record(tx, { schoolId: school.id, action: 'admissions.enquiry_received', entityType: 'admission_application', entityId: row.id, actorUserId: null });
      return { applicationNumber: row.applicationNumber, school: school.name, alreadyReceived: false };
    });
  }
}

/**
 * Admissions for the school office: the pipeline from enquiry to admission.
 * Admitting an offered application creates the student, their enrollment and
 * guardian through the normal admission path (a parent who already has a child
 * here, matched by phone, is linked rather than duplicated).
 */
@ApiTags('Admissions')
@ApiCookieAuth()
@Controller('admissions')
export class AdmissionsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly students: StudentsService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('admissions:read')
  @ApiOperation({ summary: 'Applications, newest first, with a count for each stage' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: ApplicationQueryDto) {
    this.scope.requireAll(a, 'admissions:read');
    return this.db.run(async (tx) => {
      const base: Prisma.AdmissionApplicationWhereInput[] = [];
      if (q.gradeId) base.push({ gradeId: q.gradeId });
      if (q.academicYearId) base.push({ academicYearId: q.academicYearId });
      if (q.search) {
        const s = q.search.trim();
        base.push({ OR: [
          { applicationNumber: { contains: s, mode: 'insensitive' } }, { firstName: { contains: s, mode: 'insensitive' } }, { lastName: { contains: s, mode: 'insensitive' } },
          { guardianName: { contains: s, mode: 'insensitive' } }, { guardianPhone: { contains: s.replace(/[\s-]/g, '') } },
        ] });
      }
      const where = { AND: [...base, q.status ? { status: q.status } : {}] };
      const [items, total, stages] = await inSequence(
        () => tx.admissionApplication.findMany({ where, select: APP_SELECT, orderBy: { createdAt: 'desc' }, skip: q.skip, take: q.take }),
        () => tx.admissionApplication.count({ where }),
        () => tx.admissionApplication.groupBy({ by: ['status'], where: { AND: base }, _count: { _all: true } }),
      );
      const counts = Object.fromEntries(['ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED', 'ADMITTED', 'REJECTED', 'WITHDRAWN'].map((st) => [st, stages.find((g) => g.status === st)?._count._all ?? 0]));
      return { ...paged(items.map((r) => this.present(a, r)), total, q), counts, onlineForm: await this.settings.onlineAdmissions(a.schoolId) };
    });
  }

  @Get(':id')
  @RequirePermissions('admissions:read')
  get(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'admissions:read');
    return this.db.run(async (tx) => {
      const r = await tx.admissionApplication.findUnique({ where: { id }, select: APP_SELECT });
      if (!r) throw new NotFoundException('Application not found');
      const sections = await tx.section.findMany({
        where: { gradeId: r.grade.id, academicYearId: r.academicYear.id },
        select: { id: true, name: true, capacity: true, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } }, orderBy: { name: 'asc' },
      });
      const log = await tx.auditLog.findMany({ where: { entityType: 'admission_application', entityId: id }, select: { action: true, createdAt: true, metadata: true, actorUserId: true }, orderBy: { createdAt: 'asc' } });
      const actors = await tx.user.findMany({ where: { id: { in: log.map((l) => l.actorUserId).filter((x): x is string => Boolean(x)) } }, select: { id: true, fullName: true } });
      const history = log.map((l) => ({
        action: l.action.replace('admissions.', ''), at: l.createdAt,
        by: actors.find((u) => u.id === l.actorUserId)?.fullName ?? (l.action === 'admissions.enquiry_received' ? 'Online form' : null),
        note: (l.metadata as Record<string, unknown>)?.note ?? null,
      }));
      return { ...this.present(a, r), sections: sections.map((s) => ({ id: s.id, name: s.name, capacity: s.capacity, enrolled: s._count.enrollments })), history };
    });
  }

  @Post()
  @RequirePermissions('admissions:manage')
  @ApiOperation({ summary: 'Record an enquiry or application taken at the office' })
  create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateApplicationDto) {
    this.scope.requireAll(a, 'admissions:manage');
    return this.db.run(async (tx) => {
      const dob = dateOnly(dto.dateOfBirth);
      await checkTarget(tx, dto.academicYearId, dto.gradeId, dob);
      const dup = await findDuplicate(tx, dto);
      if (dup) throw new ConflictException(`This child already has an open application, ${dup.applicationNumber}`);
      const { status, ...fields } = dto;
      const row = await tx.admissionApplication.create({
        data: { schoolId: a.schoolId, applicationNumber: await nextNumber(tx, a.schoolId), ...fields, dateOfBirth: dob, source: 'OFFICE', status: status ?? 'APPLIED' },
        select: APP_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'admissions.created', entityType: 'admission_application', entityId: row.id, metadata: { status: row.status } });
      return this.present(a, row);
    });
  }

  @Patch(':id')
  @RequirePermissions('admissions:manage')
  update(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateApplicationDto) {
    this.scope.requireAll(a, 'admissions:manage');
    return this.db.run(async (tx) => {
      const r = await tx.admissionApplication.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Application not found');
      if (!OPEN.includes(r.status)) throw new ConflictException('A closed application cannot be edited');
      const dob = dto.dateOfBirth ? dateOnly(dto.dateOfBirth) : undefined;
      if (dto.gradeId || dob) await checkTarget(tx, r.academicYearId, dto.gradeId ?? r.gradeId, dob ?? r.dateOfBirth);
      const row = await tx.admissionApplication.update({ where: { id }, data: { ...dto, dateOfBirth: dob }, select: APP_SELECT });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'admissions.updated', entityType: 'admission_application', entityId: id, metadata: { fields: Object.keys(dto) } });
      return this.present(a, row);
    });
  }

  @Post(':id/status')
  @RequirePermissions('admissions:manage')
  @ApiOperation({ summary: 'Move an application along: applied, interview (with a time), offered, rejected or withdrawn' })
  move(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    this.scope.requireAll(a, 'admissions:manage');
    return this.db.run(async (tx) => {
      const r = await this.lock(tx, id);
      if (!canMove(r.status, dto.status)) throw new ConflictException(`An application that is ${r.status.toLowerCase()} cannot move to ${dto.status.toLowerCase()}`);
      if (dto.status === 'INTERVIEW' && !dto.interviewAt) throw new BadRequestException('Give the interview date and time');
      const row = await tx.admissionApplication.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.interviewAt ? { interviewAt: new Date(dto.interviewAt) } : {}),
          ...(dto.note && dto.status !== 'INTERVIEW' ? { decisionNote: dto.note } : {}),
        },
        select: APP_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: `admissions.${dto.status.toLowerCase()}`, entityType: 'admission_application', entityId: id, metadata: { from: r.status, note: dto.note ?? null } });
      return this.present(a, row);
    });
  }

  @Post(':id/admit')
  @RequirePermissions('admissions:manage', 'students:manage')
  @ApiOperation({ summary: 'Admit an offered application: creates the student, enrollment and guardian' })
  admit(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdmitApplicationDto) {
    this.scope.requireAll(a, 'admissions:manage');
    this.scope.requireAll(a, 'students:manage');
    return this.db.run(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'OFFERED') throw new ConflictException('Only an application with an offer can be admitted');
      const section = await tx.section.findUnique({ where: { id: dto.sectionId }, select: { gradeId: true, academicYearId: true } });
      if (!section) throw new NotFoundException('Section not found');
      if (section.gradeId !== r.gradeId || section.academicYearId !== r.academicYearId) throw new BadRequestException('Choose a section of the class and year applied for');
      // A parent already known to the school (same phone) is linked, so siblings share one guardian record and login.
      const known = await tx.guardian.findFirst({ where: { phone: r.guardianPhone }, select: { id: true } });
      const student = await this.students.admit(tx, a, {
        firstName: r.firstName, lastName: r.lastName ?? undefined, dateOfBirth: r.dateOfBirth.toISOString().slice(0, 10), gender: r.gender,
        sectionId: dto.sectionId, rollNumber: dto.rollNumber, admissionDate: dto.admissionDate, addressLine1: r.address?.slice(0, 200) ?? undefined,
        guardians: [known
          ? { guardianId: known.id, relationship: r.guardianRelation, isPrimary: true }
          : { guardian: { fullName: r.guardianName, phone: r.guardianPhone, email: r.guardianEmail ?? undefined }, relationship: r.guardianRelation, isPrimary: true }],
      });
      const row = await tx.admissionApplication.update({ where: { id }, data: { status: 'ADMITTED', studentId: student.id }, select: APP_SELECT });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'admissions.admitted', entityType: 'admission_application', entityId: id, metadata: { studentId: student.id, admissionNumber: student.admissionNumber, linkedExistingGuardian: Boolean(known) } });
      return { ...this.present(a, row), linkedExistingGuardian: Boolean(known) };
    });
  }

  private async lock(tx: Tx, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM admission_applications WHERE id = ${id}::uuid FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Application not found');
    return tx.admissionApplication.findUniqueOrThrow({ where: { id } });
  }

  private present(a: SchoolActor, r: Prisma.AdmissionApplicationGetPayload<{ select: typeof APP_SELECT }>) {
    const manage = this.scope.has(a, 'admissions:manage', 'ALL');
    return {
      ...r,
      ageAtStart: ageOn(r.dateOfBirth, r.academicYear.startDate),
      nextSteps: manage ? (['APPLIED', 'INTERVIEW', 'OFFERED', 'REJECTED', 'WITHDRAWN'] as AdmissionStatus[]).filter((s) => canMove(r.status, s)) : [],
      canAdmit: manage && this.scope.has(a, 'students:manage', 'ALL') && r.status === 'OFFERED',
    };
  }
}

