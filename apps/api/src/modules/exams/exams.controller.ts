import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { dateOnly } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CreateExamDto, ExamQueryDto, MarksQueryDto, PublishDto, SaveMarksDto, SavePapersDto, UpdateExamDto } from './dto.js';

const PAPER_SELECT = {
  id: true, date: true, startTime: true, durationMins: true, maxMarks: true, passingMarks: true,
  grade: { select: { id: true, name: true, sortOrder: true } }, subject: { select: { id: true, name: true, code: true } },
} satisfies Prisma.ExamPaperSelect;

@ApiTags('Examinations')
@ApiCookieAuth()
@Controller('exams')
export class ExamsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  /** Students and parents see an exam once its schedule is published, and only their own classes' papers. */
  private async familyGrades(tx: Tx, a: SchoolActor, studentId?: string): Promise<string[] | null> {
    if (a.userType === 'STAFF' && !studentId) return null;
    if (studentId) await this.scope.assertStudent(tx, a, studentId, 'exams:read');
    const students = await tx.student.findMany({
      where: studentId ? { id: studentId } : this.scope.studentWhere(a, 'exams:read'),
      select: { enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { section: { select: { gradeId: true } } } } },
    });
    return [...new Set(students.flatMap((s) => s.enrollments.map((e) => e.section.gradeId)))];
  }

  @Get()
  @RequirePermissions('exams:read')
  @ApiOperation({ summary: 'Examinations in a year with their schedule' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: ExamQueryDto) {
    return this.db.run(async (tx) => {
      const grades = await this.familyGrades(tx, a, q.studentId);
      const where: Prisma.ExamWhereInput = {
        ...(q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } }),
        ...(a.userType !== 'STAFF' ? { schedulePublished: true } : {}),
      };
      const exams = await tx.exam.findMany({
        where, orderBy: { startDate: 'asc' },
        select: {
          id: true, name: true, startDate: true, endDate: true, schedulePublished: true, resultsPublishedAt: true,
          category: { select: { id: true, name: true, code: true, weightage: true } },
          papers: { where: grades ? { gradeId: { in: grades } } : {}, select: PAPER_SELECT, orderBy: [{ date: 'asc' }, { startTime: 'asc' }] },
        },
      });
      return exams.filter((e) => !grades || e.papers.length > 0);
    });
  }

  @Get(':id')
  @RequirePermissions('exams:read')
  get(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Query() q: ExamQueryDto) {
    return this.db.run(async (tx) => {
      const grades = await this.familyGrades(tx, a, q.studentId);
      const exam = await tx.exam.findFirst({
        where: { id, ...(a.userType !== 'STAFF' ? { schedulePublished: true } : {}) },
        select: {
          id: true, name: true, startDate: true, endDate: true, schedulePublished: true, resultsPublishedAt: true, academicYearId: true,
          category: { select: { id: true, name: true, code: true, weightage: true, defaultMaxMarks: true, passingMarks: true } },
          papers: { where: grades ? { gradeId: { in: grades } } : {}, select: PAPER_SELECT, orderBy: [{ grade: { sortOrder: 'asc' } }, { date: 'asc' }] },
        },
      });
      if (!exam) throw new NotFoundException('Exam not found');
      return exam;
    });
  }

  @Post()
  @RequirePermissions('exams:manage')
  create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateExamDto) {
    this.scope.requireAll(a, 'exams:manage');
    return this.db.run(async (tx) => {
      const year = await tx.academicYear.findFirst({ where: { isCurrent: true } });
      if (!year) throw new BadRequestException('Set a current academic year first');
      const [start, end] = [dateOnly(dto.startDate), dateOnly(dto.endDate)];
      if (start > end) throw new BadRequestException('startDate must not be after endDate');
      if (start < year.startDate || end > year.endDate) throw new BadRequestException(`Dates must fall within ${year.name}`);
      const exam = await guardPrisma(tx.exam.create({ data: { schoolId: a.schoolId, academicYearId: year.id, examCategoryId: dto.examCategoryId, name: dto.name, startDate: start, endDate: end } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.created', entityType: 'exam', entityId: exam.id });
      return exam;
    });
  }

  @Patch(':id')
  @RequirePermissions('exams:manage')
  update(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExamDto) {
    this.scope.requireAll(a, 'exams:manage');
    return this.db.run(async (tx) => {
      const exam = await tx.exam.findUnique({ where: { id }, include: { academicYear: true } });
      if (!exam) throw new NotFoundException('Exam not found');
      const start = dto.startDate ? dateOnly(dto.startDate) : exam.startDate;
      const end = dto.endDate ? dateOnly(dto.endDate) : exam.endDate;
      if (start > end) throw new BadRequestException('startDate must not be after endDate');
      if (start < exam.academicYear.startDate || end > exam.academicYear.endDate) throw new BadRequestException(`Dates must fall within ${exam.academicYear.name}`);
      const outside = await tx.examPaper.count({ where: { examId: id, OR: [{ date: { lt: start } }, { date: { gt: end } }] } });
      if (outside) throw new BadRequestException('Some papers fall outside the new dates');
      const updated = await guardPrisma(tx.exam.update({ where: { id }, data: { name: dto.name, examCategoryId: dto.examCategoryId, startDate: start, endDate: end, schedulePublished: dto.schedulePublished } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.updated', entityType: 'exam', entityId: id, metadata: { fields: Object.keys(dto) } });
      return updated;
    });
  }

  @Put(':id/papers')
  @RequirePermissions('exams:manage')
  @ApiOperation({ summary: 'Add or update papers (one per class and subject). Subjects must be in the class curriculum.' })
  savePapers(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SavePapersDto) {
    this.scope.requireAll(a, 'exams:manage');
    return this.db.run(async (tx) => {
      const exam = await tx.exam.findUnique({ where: { id } });
      if (!exam) throw new NotFoundException('Exam not found');
      if (exam.resultsPublishedAt) throw new ConflictException('Results are published; unpublish them before changing papers');
      const curriculum = new Set((await tx.gradeSubject.findMany({ where: { academicYearId: exam.academicYearId }, select: { gradeId: true, subjectId: true } })).map((g) => `${g.gradeId}:${g.subjectId}`));
      for (const p of dto.papers) {
        const date = dateOnly(p.date);
        if (date < exam.startDate || date > exam.endDate) throw new BadRequestException(`Paper date ${p.date} is outside the exam dates`);
        if (!curriculum.has(`${p.gradeId}:${p.subjectId}`)) throw new BadRequestException('A paper\'s subject is not in that class\'s curriculum');
        if (p.passingMarks !== undefined && p.passingMarks > p.maxMarks) throw new BadRequestException('Passing marks cannot exceed maximum marks');
        const existing = await tx.examPaper.findUnique({ where: { examId_gradeId_subjectId: { examId: id, gradeId: p.gradeId, subjectId: p.subjectId } }, include: { marks: { orderBy: { marksObtained: 'desc' }, take: 1 } } });
        if (existing && existing.marks[0]?.marksObtained && Number(existing.marks[0].marksObtained) > p.maxMarks) throw new BadRequestException('Entered marks already exceed the new maximum');
        const data = { date, startTime: p.startTime, durationMins: p.durationMins, maxMarks: p.maxMarks, passingMarks: p.passingMarks ?? null };
        await tx.examPaper.upsert({
          where: { examId_gradeId_subjectId: { examId: id, gradeId: p.gradeId, subjectId: p.subjectId } },
          create: { schoolId: a.schoolId, examId: id, gradeId: p.gradeId, subjectId: p.subjectId, ...data },
          update: data,
        });
      }
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.papers_saved', entityType: 'exam', entityId: id, metadata: { count: dto.papers.length } });
      return tx.examPaper.findMany({ where: { examId: id }, select: PAPER_SELECT, orderBy: [{ grade: { sortOrder: 'asc' } }, { date: 'asc' }] });
    });
  }

  @Delete(':id/papers/:paperId')
  @HttpCode(204)
  @RequirePermissions('exams:manage')
  async deletePaper(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Param('paperId', ParseUUIDPipe) paperId: string) {
    this.scope.requireAll(a, 'exams:manage');
    await this.db.run(async (tx) => {
      const paper = await tx.examPaper.findFirst({ where: { id: paperId, examId: id }, include: { exam: true, _count: { select: { marks: true } } } });
      if (!paper) throw new NotFoundException('Paper not found');
      if (paper._count.marks) throw new ConflictException('Marks have been entered for this paper');
      await tx.examPaper.delete({ where: { id: paperId } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.paper_deleted', entityType: 'exam', entityId: id, metadata: { paperId } });
    });
  }

  // ───────── Marks entry ─────────

  private async paperForSection(tx: Tx, a: SchoolActor, examId: string, paperId: string, sectionId: string, write: boolean) {
    const paper = await tx.examPaper.findFirst({
      where: { id: paperId, examId },
      include: { exam: { select: { id: true, name: true, resultsPublishedAt: true } }, subject: { select: { id: true, name: true } }, grade: { select: { id: true, name: true } } },
    });
    if (!paper) throw new NotFoundException('Paper not found');
    const section = await tx.section.findUnique({ where: { id: sectionId } });
    if (!section) throw new NotFoundException('Section not found');
    if (section.gradeId !== paper.gradeId) throw new BadRequestException('This section is not in the paper\'s class');
    const canEnter = this.scope.has(a, 'exams:enter_marks', 'ALL') || (this.scope.has(a, 'exams:enter_marks', 'ASSIGNED') && (await this.scope.teaches(tx, a.staffId, sectionId, paper.subjectId)));
    const canView = canEnter || this.scope.has(a, 'exams:read', 'ALL');
    if (write ? !canEnter : !canView) throw new ForbiddenException(`You do not teach ${paper.subject.name} in this section`);
    return { paper, section, canEnter };
  }

  @Get(':id/papers/:paperId/marks')
  @RequirePermissions('exams:read')
  @ApiOperation({ summary: 'Marks sheet for a paper and section (subject teacher or school-wide roles)' })
  marks(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Param('paperId', ParseUUIDPipe) paperId: string, @Query() q: MarksQueryDto) {
    return this.db.run(async (tx) => {
      const { paper, canEnter } = await this.paperForSection(tx, a, id, paperId, q.sectionId, false);
      const roster = await tx.enrollment.findMany({
        where: { sectionId: q.sectionId, status: 'ACTIVE' }, orderBy: { rollNumber: 'asc' },
        select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
      });
      const marks = await tx.examMark.findMany({ where: { paperId, studentId: { in: roster.map((r) => r.student.id) } } });
      return {
        paper: { id: paper.id, exam: paper.exam, subject: paper.subject, grade: paper.grade, maxMarks: paper.maxMarks, passingMarks: paper.passingMarks, date: paper.date },
        locked: Boolean(paper.exam.resultsPublishedAt), canEnter: canEnter && !paper.exam.resultsPublishedAt,
        students: roster.map((r) => {
          const m = marks.find((x) => x.studentId === r.student.id);
          return { ...r.student, rollNumber: r.rollNumber, marks: m?.marksObtained === null || m?.marksObtained === undefined ? null : Number(m.marksObtained), isAbsent: m?.isAbsent ?? false, remark: m?.remark ?? null, entered: Boolean(m) };
        }),
      };
    });
  }

  @Put(':id/papers/:paperId/marks')
  @RequirePermissions('exams:enter_marks')
  @ApiOperation({ summary: 'Enter or correct marks. Locked once results are published.' })
  saveMarks(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Param('paperId', ParseUUIDPipe) paperId: string, @Body() dto: SaveMarksDto) {
    return this.db.run(async (tx) => {
      const { paper } = await this.paperForSection(tx, a, id, paperId, dto.sectionId, true);
      if (paper.exam.resultsPublishedAt) throw new ConflictException('Results are published. Marks are locked.');
      const onRoll = new Set((await tx.enrollment.findMany({ where: { sectionId: dto.sectionId, status: 'ACTIVE' }, select: { studentId: true } })).map((e) => e.studentId));
      for (const e of dto.entries) {
        if (!onRoll.has(e.studentId)) throw new BadRequestException('Every student must be on this section\'s roll');
        if (!e.isAbsent && (e.marks === null || e.marks === undefined)) throw new BadRequestException('Enter marks or mark the student absent');
        if (!e.isAbsent && e.marks! > paper.maxMarks) throw new BadRequestException(`Marks cannot exceed ${paper.maxMarks}`);
      }
      const before = new Map((await tx.examMark.findMany({ where: { paperId, studentId: { in: dto.entries.map((e) => e.studentId) } } })).map((m) => [m.studentId, m]));
      for (const e of dto.entries) {
        const data = { marksObtained: e.isAbsent ? null : e.marks!, isAbsent: e.isAbsent ?? false, remark: e.remark ?? null, enteredById: a.userId };
        await tx.examMark.upsert({ where: { paperId_studentId: { paperId, studentId: e.studentId } }, create: { schoolId: a.schoolId, paperId, studentId: e.studentId, ...data }, update: data });
      }
      const corrected = dto.entries.filter((e) => before.has(e.studentId) && (Number(before.get(e.studentId)!.marksObtained ?? -1) !== (e.isAbsent ? -1 : e.marks) || before.get(e.studentId)!.isAbsent !== (e.isAbsent ?? false)));
      await this.audit.record(tx, {
        schoolId: a.schoolId, action: 'exam.marks_entered', entityType: 'exam_paper', entityId: paperId,
        metadata: { sectionId: dto.sectionId, count: dto.entries.length, corrected: corrected.map((e) => ({ studentId: e.studentId, from: before.get(e.studentId)!.marksObtained?.toString() ?? 'AB', to: e.isAbsent ? 'AB' : e.marks })).slice(0, 50) },
      });
      return { saved: dto.entries.length };
    });
  }

  // ───────── Monitoring and publishing ─────────

  @Get(':id/progress')
  @RequirePermissions('exams:read')
  @ApiOperation({ summary: 'Marks-entry progress for every paper and section (school-wide roles)' })
  progress(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.scope.has(a, 'exams:read', 'ALL')) throw new ForbiddenException('Needs school-wide exam access');
    return this.db.run(async (tx) => this.progressFor(tx, id));
  }

  private async progressFor(tx: Tx, examId: string) {
    const exam = await tx.exam.findUnique({ where: { id: examId }, select: { id: true, name: true, academicYearId: true, resultsPublishedAt: true } });
    if (!exam) throw new NotFoundException('Exam not found');
    const papers = await tx.examPaper.findMany({ where: { examId }, select: { id: true, gradeId: true, grade: { select: { name: true, sortOrder: true } }, subject: { select: { id: true, name: true } } }, orderBy: [{ grade: { sortOrder: 'asc' } }, { subject: { name: 'asc' } }] });
    const sections = await tx.section.findMany({
      where: { academicYearId: exam.academicYearId, gradeId: { in: [...new Set(papers.map((p) => p.gradeId))] } },
      select: { id: true, name: true, gradeId: true, enrollments: { where: { status: 'ACTIVE' }, select: { studentId: true } }, teachingAssignments: { select: { subjectId: true, staff: { select: { user: { select: { fullName: true } } } } } } },
    });
    const marks = await tx.examMark.findMany({ where: { paperId: { in: papers.map((p) => p.id) } }, select: { paperId: true, studentId: true } });
    const rows = papers.flatMap((p) => sections.filter((s) => s.gradeId === p.gradeId).map((s) => {
      const ids = new Set(s.enrollments.map((e) => e.studentId));
      const entered = marks.filter((m) => m.paperId === p.id && ids.has(m.studentId)).length;
      return {
        paperId: p.id, sectionId: s.id, section: `${p.grade.name} ${s.name}`, subject: p.subject.name,
        teacher: s.teachingAssignments.find((t) => t.subjectId === p.subject.id)?.staff.user.fullName ?? null,
        entered, strength: ids.size, complete: entered >= ids.size,
      };
    }));
    return { exam, complete: rows.filter((r) => r.complete).length, total: rows.length, rows };
  }

  @Post(':id/publish')
  @RequirePermissions('exams:publish')
  @ApiOperation({ summary: 'Approve and publish results to students and parents. Locks marks.' })
  publish(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishDto) {
    this.scope.requireAll(a, 'exams:publish');
    return this.db.run(async (tx) => {
      const p = await this.progressFor(tx, id);
      if (p.exam.resultsPublishedAt) throw new ConflictException('Results are already published');
      if (p.complete < p.total && !dto.force) throw new ConflictException(`Marks are missing for ${p.total - p.complete} of ${p.total} class-subject sheets. Publish with force to go ahead.`);
      const exam = await tx.exam.update({ where: { id }, data: { resultsPublishedAt: new Date(), schedulePublished: true } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.results_published', entityType: 'exam', entityId: id, metadata: { incompleteSheets: p.total - p.complete } });
      // Every student who sat a paper in this exam, and their parents.
      const students = await tx.examMark.findMany({ where: { paper: { examId: id } }, distinct: ['studentId'], select: { studentId: true } });
      await this.notifications.notifyFamilies(tx, a.schoolId, students.map((s) => s.studentId), {
        template: 'results.published', students: true, params: { exam: exam.name }, link: '/results', dedupe: (sid) => `results:${id}:${sid}`,
      });
      return exam;
    });
  }

  @Post(':id/unpublish')
  @RequirePermissions('exams:publish')
  @ApiOperation({ summary: 'Withdraw published results so marks can be corrected' })
  unpublish(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'exams:publish');
    return this.db.run(async (tx) => {
      const exam = await guardPrisma(tx.exam.update({ where: { id }, data: { resultsPublishedAt: null } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'exam.results_unpublished', entityType: 'exam', entityId: id });
      return exam;
    });
  }
}
