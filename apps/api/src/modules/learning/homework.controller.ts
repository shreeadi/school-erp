import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { paged } from '../../common/pagination.js';
import type { SchoolActor } from '../../common/request-context.js';
import { dateOnly } from '../../common/dates.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { attachFiles } from '../storage/attach.js';
import { StorageService } from '../storage/storage.service.js';
import { FILE_SELECT } from '../storage/files.controller.js';
import { CreateHomeworkDto, GradeSubmissionDto, HomeworkQueryDto, SubmitHomeworkDto, UpdateHomeworkDto } from './dto.js';

const HOMEWORK_SELECT = {
  id: true, title: true, instructions: true, assignedOn: true, dueAt: true, maxMarks: true, allowSubmissions: true, allowLate: true, createdAt: true, updatedAt: true,
  subject: { select: { id: true, name: true, code: true } },
  section: { select: { id: true, name: true, grade: { select: { id: true, name: true } } } },
  createdBy: { select: { id: true, user: { select: { fullName: true } } } },
  attachments: { select: FILE_SELECT },
} satisfies Prisma.HomeworkSelect;

const SUBMISSION_SELECT = {
  id: true, studentId: true, text: true, status: true, submittedAt: true, marks: true, feedback: true, gradedAt: true, updatedAt: true,
  gradedBy: { select: { user: { select: { fullName: true } } } },
  attachments: { select: FILE_SELECT },
} satisfies Prisma.HomeworkSubmissionSelect;

@ApiTags('Homework')
@ApiCookieAuth()
@Controller('homework')
export class HomeworkController {
  constructor(
    private readonly db: TenantDb,
    private readonly scope: AccessScopeService,
    private readonly settings: SchoolSettingsService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions('homework:read')
  @ApiOperation({ summary: 'Homework the caller can see, with submission status for a student or child' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: HomeworkQueryDto) {
    return this.db.run(async (tx) => {
      const and: Prisma.HomeworkWhereInput[] = [this.scope.homeworkWhere(a)];
      let forStudent = a.studentId;
      if (q.studentId) {
        await this.scope.assertStudent(tx, a, q.studentId, 'homework:read');
        const enr = await this.scope.currentEnrollment(tx, q.studentId);
        and.push({ sectionId: enr?.sectionId ?? '00000000-0000-0000-0000-000000000000' });
        forStudent = q.studentId;
      }
      if (q.sectionId) and.push({ sectionId: q.sectionId });
      if (q.subjectId) and.push({ subjectId: q.subjectId });
      if (q.mine && a.staffId) and.push({ createdById: a.staffId });
      const now = new Date();
      if (q.when === 'upcoming') and.push({ dueAt: { gte: now } });
      if (q.when === 'past') and.push({ dueAt: { lt: now } });
      const where = { AND: and };
      const [items, total] = [
        await tx.homework.findMany({
          where, select: { ...HOMEWORK_SELECT, _count: { select: { submissions: true } } },
          orderBy: { dueAt: q.when === 'past' ? 'desc' : 'asc' }, skip: q.skip, take: q.take,
        }),
        await tx.homework.count({ where }),
      ];
      // Submission status for one student (the student themself, or the child a parent picked).
      const mine = forStudent
        ? await tx.homeworkSubmission.findMany({ where: { studentId: forStudent, homeworkId: { in: items.map((h) => h.id) } }, select: { homeworkId: true, status: true, marks: true, submittedAt: true } })
        : [];
      // Teachers see how many submissions still need grading.
      const pending = a.userType === 'STAFF'
        ? await tx.homeworkSubmission.groupBy({ by: ['homeworkId'], where: { homeworkId: { in: items.map((h) => h.id) }, status: { in: ['SUBMITTED', 'LATE'] } }, _count: { _all: true } })
        : [];
      const strength = a.userType === 'STAFF'
        ? await tx.enrollment.groupBy({ by: ['sectionId'], where: { sectionId: { in: [...new Set(items.map((h) => h.section.id))] }, status: 'ACTIVE' }, _count: { _all: true } })
        : [];
      return paged(items.map(({ _count, ...h }) => ({
        ...h,
        submissionCount: a.userType === 'STAFF' ? _count.submissions : undefined,
        toGrade: a.userType === 'STAFF' ? pending.find((p) => p.homeworkId === h.id)?._count._all ?? 0 : undefined,
        classStrength: a.userType === 'STAFF' ? strength.find((s) => s.sectionId === h.section.id)?._count._all ?? 0 : undefined,
        submission: forStudent ? mine.find((m) => m.homeworkId === h.id) ?? null : undefined,
      })), total, q);
    });
  }

  @Get(':id')
  @RequirePermissions('homework:read')
  @ApiOperation({ summary: 'Homework with attachments. Teachers get every student\'s submission; students and parents only their own.' })
  get(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const hw = await tx.homework.findFirst({ where: { AND: [{ id }, this.scope.homeworkWhere(a)] }, select: HOMEWORK_SELECT });
      if (!hw) throw new NotFoundException('Homework not found');
      const submissions = await tx.homeworkSubmission.findMany({ where: { AND: [{ homeworkId: id }, this.scope.submissionWhere(a)] }, select: SUBMISSION_SELECT });
      let roster: { id: string; firstName: string; lastName: string | null; rollNumber: number | null }[] = [];
      if (a.userType === 'STAFF') {
        roster = (await tx.enrollment.findMany({
          where: { sectionId: hw.section.id, status: 'ACTIVE' }, orderBy: { rollNumber: 'asc' },
          select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true } } },
        })).map((e) => ({ ...e.student, rollNumber: e.rollNumber }));
      } else {
        const where = this.scope.studentWhere(a, 'homework:read');
        roster = (await tx.student.findMany({
          where: { AND: [where, { enrollments: { some: { sectionId: hw.section.id, status: 'ACTIVE' } } }] },
          select: { id: true, firstName: true, lastName: true },
        })).map((s) => ({ ...s, rollNumber: null }));
      }
      return {
        ...hw,
        canEdit: await this.canEdit(tx, a, hw.createdBy.id),
        canGrade: a.userType === 'STAFF' && (await this.canGrade(tx, a, hw)),
        canSubmit: this.scope.has(a, 'homework:submit', 'OWN') && Boolean(a.studentId) && roster.some((r) => r.id === a.studentId),
        students: roster.map((s) => ({ ...s, submission: submissions.find((x) => x.studentId === s.id) ?? null })),
      };
    });
  }

  @Post()
  @RequirePermissions('homework:manage')
  @ApiOperation({ summary: 'Set homework for a section and subject you teach' })
  create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateHomeworkDto) {
    return this.db.run(async (tx) => {
      await this.scope.assertTeaches(tx, a, 'homework:manage', dto.sectionId, dto.subjectId);
      if (!a.staffId) throw new ForbiddenException('Only staff can set homework');
      const section = await tx.section.findUniqueOrThrow({ where: { id: dto.sectionId } });
      const inCurriculum = await tx.gradeSubject.count({ where: { gradeId: section.gradeId, academicYearId: section.academicYearId, subjectId: dto.subjectId } });
      if (!inCurriculum) throw new BadRequestException('This subject is not in the class curriculum');
      const due = new Date(dto.dueAt);
      if (due.getTime() < Date.now()) throw new BadRequestException('The due date is in the past');
      const hw = await tx.homework.create({
        data: {
          schoolId: a.schoolId, academicYearId: section.academicYearId, sectionId: dto.sectionId, subjectId: dto.subjectId, createdById: a.staffId,
          title: dto.title, instructions: dto.instructions, assignedOn: await this.settings.today(a.schoolId), dueAt: due,
          maxMarks: dto.maxMarks, allowSubmissions: dto.allowSubmissions ?? true, allowLate: dto.allowLate ?? true,
        },
      });
      await attachFiles(tx, a.userId, dto.fileIds, { homeworkId: hw.id });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'homework.created', entityType: 'homework', entityId: hw.id, metadata: { sectionId: dto.sectionId, subjectId: dto.subjectId } });
      const subject = await tx.subject.findUniqueOrThrow({ where: { id: dto.subjectId }, select: { name: true } });
      const family = await this.notifications.familyUsers(tx, { sectionIds: [dto.sectionId], students: true, guardians: true });
      await this.notifications.notify(tx, a.schoolId, {
        userIds: family.map((f) => f.userId), template: 'homework.assigned', link: '/homework', dedupeKey: `homework:${hw.id}`,
        params: { subject: subject.name, title: dto.title, due: dateOnly(new Intl.DateTimeFormat('en-CA', { timeZone: (await this.settings.get(a.schoolId)).timezone }).format(due)) },
      });
      return tx.homework.findUniqueOrThrow({ where: { id: hw.id }, select: HOMEWORK_SELECT });
    });
  }

  @Patch(':id')
  @RequirePermissions('homework:manage')
  update(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateHomeworkDto) {
    return this.db.run(async (tx) => {
      const hw = await tx.homework.findFirst({ where: { AND: [{ id }, this.scope.homeworkWhere(a)] } });
      if (!hw) throw new NotFoundException('Homework not found');
      if (!(await this.canEdit(tx, a, hw.createdById))) throw new ForbiddenException('Only the teacher who set this homework can change it');
      if (dto.maxMarks !== undefined) {
        const over = await tx.homeworkSubmission.count({ where: { homeworkId: id, marks: { gt: dto.maxMarks } } });
        if (over) throw new BadRequestException('Some submissions already have more marks than the new maximum');
      }
      const { fileIds, dueAt, ...rest } = dto;
      await tx.homework.update({ where: { id }, data: { ...rest, dueAt: dueAt ? new Date(dueAt) : undefined } });
      await attachFiles(tx, a.userId, fileIds, { homeworkId: id });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'homework.updated', entityType: 'homework', entityId: id, metadata: { fields: Object.keys(dto) } });
      return tx.homework.findUniqueOrThrow({ where: { id }, select: HOMEWORK_SELECT });
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('homework:manage')
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const keys = await this.db.run(async (tx) => {
      const hw = await tx.homework.findFirst({ where: { AND: [{ id }, this.scope.homeworkWhere(a)] }, include: { _count: { select: { submissions: true } } } });
      if (!hw) throw new NotFoundException('Homework not found');
      if (!(await this.canEdit(tx, a, hw.createdById))) throw new ForbiddenException('Only the teacher who set this homework can delete it');
      if (hw._count.submissions && !this.scope.has(a, 'homework:manage', 'ALL')) throw new BadRequestException('Students have already submitted work for this homework');
      const files = await tx.storedFile.findMany({ where: { OR: [{ homeworkId: id }, { submission: { homeworkId: id } }] }, select: { storageKey: true } });
      await tx.homework.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'homework.deleted', entityType: 'homework', entityId: id, metadata: { title: hw.title } });
      return files.map((f) => f.storageKey);
    });
    for (const k of keys) await this.storage.remove(k).catch(() => undefined);
  }

  @Put(':id/submission')
  @RequirePermissions('homework:submit')
  @ApiOperation({ summary: 'Submit (or resubmit) your work. Late work is marked LATE; graded work cannot be changed.' })
  submit(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitHomeworkDto) {
    const studentId = a.studentId;
    if (!studentId) throw new ForbiddenException('Only students submit homework');
    if (!dto.text?.trim() && !dto.fileIds?.length) throw new BadRequestException('Add some text or attach a file');
    return this.db.run(async (tx) => {
      const hw = await tx.homework.findFirst({ where: { AND: [{ id }, this.scope.homeworkWhere(a)] } });
      if (!hw) throw new NotFoundException('Homework not found');
      const enr = await this.scope.currentEnrollment(tx, studentId);
      if (enr?.sectionId !== hw.sectionId) throw new NotFoundException('Homework not found');
      if (!hw.allowSubmissions) throw new BadRequestException('This homework does not take online submissions');
      const late = Date.now() > hw.dueAt.getTime();
      if (late && !hw.allowLate) throw new BadRequestException('The due date has passed and late submissions are closed');
      const existing = await tx.homeworkSubmission.findUnique({ where: { homeworkId_studentId: { homeworkId: id, studentId } } });
      if (existing?.status === 'GRADED') throw new BadRequestException('This work has been graded and cannot be changed');
      const data = { text: dto.text ?? null, status: late ? 'LATE' as const : 'SUBMITTED' as const, submittedAt: new Date() };
      const sub = existing
        ? await tx.homeworkSubmission.update({ where: { id: existing.id }, data })
        : await tx.homeworkSubmission.create({ data: { schoolId: a.schoolId, homeworkId: id, studentId, ...data } });
      await attachFiles(tx, a.userId, dto.fileIds, { submissionId: sub.id });
      await this.audit.record(tx, { schoolId: a.schoolId, action: existing ? 'homework.resubmitted' : 'homework.submitted', entityType: 'homework_submission', entityId: sub.id, metadata: { homeworkId: id, late } });
      return tx.homeworkSubmission.findUniqueOrThrow({ where: { id: sub.id }, select: SUBMISSION_SELECT });
    });
  }

  @Patch('submissions/:submissionId')
  @RequirePermissions('homework:manage')
  @ApiOperation({ summary: 'Grade a submission or return it for rework, with feedback' })
  grade(@CurrentSchoolActor() a: SchoolActor, @Param('submissionId', ParseUUIDPipe) submissionId: string, @Body() dto: GradeSubmissionDto) {
    return this.db.run(async (tx) => {
      const sub = await tx.homeworkSubmission.findFirst({
        where: { AND: [{ id: submissionId }, this.scope.submissionWhere(a)] },
        include: { homework: { select: { id: true, maxMarks: true, createdById: true, section: { select: { id: true } }, subject: { select: { id: true } } } } },
      });
      if (!sub) throw new NotFoundException('Submission not found');
      if (!(await this.canGrade(tx, a, sub.homework))) throw new ForbiddenException('You do not teach this subject in this class');
      if (dto.status === 'GRADED' && sub.homework.maxMarks && dto.marks === undefined) throw new BadRequestException('Enter marks to grade this homework');
      if (dto.marks !== undefined && sub.homework.maxMarks && dto.marks > sub.homework.maxMarks) throw new BadRequestException(`Marks cannot exceed ${sub.homework.maxMarks}`);
      if (dto.marks !== undefined && !sub.homework.maxMarks) throw new BadRequestException('This homework is not marked; leave feedback instead');
      if (!a.staffId) throw new ForbiddenException();
      const updated = await tx.homeworkSubmission.update({
        where: { id: submissionId },
        data: { status: dto.status, marks: dto.status === 'GRADED' ? dto.marks ?? null : null, feedback: dto.feedback, gradedById: a.staffId, gradedAt: new Date() },
        select: SUBMISSION_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: dto.status === 'GRADED' ? 'homework.graded' : 'homework.returned', entityType: 'homework_submission', entityId: submissionId, metadata: { marks: dto.marks ?? null } });
      return updated;
    });
  }

  private async canEdit(tx: Tx, a: SchoolActor, createdById: string) {
    void tx;
    return this.scope.has(a, 'homework:manage', 'ALL') || (this.scope.has(a, 'homework:manage', 'ASSIGNED') && a.staffId === createdById);
  }

  /** The teacher who set it, any teacher of that subject in the section, or a school-wide role. */
  private async canGrade(tx: Tx, a: SchoolActor, hw: { createdBy?: { id: string }; createdById?: string; section: { id: string }; subject: { id: string } }) {
    if (this.scope.has(a, 'homework:manage', 'ALL')) return true;
    if (!this.scope.has(a, 'homework:manage', 'ASSIGNED') || !a.staffId) return false;
    if ((hw.createdById ?? hw.createdBy?.id) === a.staffId) return true;
    return this.scope.teaches(tx, a.staffId, hw.section.id, hw.subject.id);
  }
}
