import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { ResultsQueryDto } from './dto.js';
import { ResultsService, round1 } from './results.service.js';

@ApiTags('Results')
@ApiCookieAuth()
@Controller('results')
export class ResultsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly results: ResultsService) {}

  @Get('students/:studentId')
  @RequirePermissions('exams:read')
  @ApiOperation({ summary: 'A student\'s results by exam and a weighted report card. Students and parents see published results only.' })
  student(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string, @Query() q: ResultsQueryDto) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'exams:read');
      const enrollment = await tx.enrollment.findFirst({
        where: { studentId, ...(q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } }) },
        select: { academicYearId: true, sectionId: true, academicYear: { select: { id: true, name: true } }, section: { select: { id: true, name: true, gradeId: true, grade: { select: { name: true } } } } },
      });
      const history = await tx.enrollment.findMany({ where: { studentId }, select: { academicYear: { select: { id: true, name: true, startDate: true } } }, orderBy: { academicYear: { startDate: 'desc' } } });
      if (!enrollment) return { academicYear: null, section: null, years: history.map((h) => h.academicYear), exams: [], reportCard: null };
      const published = a.userType !== 'STAFF';
      const exams = await tx.exam.findMany({
        where: { academicYearId: enrollment.academicYearId, ...(published ? { resultsPublishedAt: { not: null } } : {}), papers: { some: { gradeId: enrollment.section.gradeId, marks: { some: { studentId } } } } },
        select: { id: true },
      });
      const r = await this.results.studentResults(tx, studentId, enrollment.academicYearId, enrollment.section.gradeId, enrollment.sectionId, exams.map((e) => e.id));
      return {
        academicYear: enrollment.academicYear,
        section: { id: enrollment.section.id, label: `${enrollment.section.grade.name} ${enrollment.section.name}` },
        years: history.map((h) => h.academicYear),
        publishedOnly: published,
        ...r,
      };
    });
  }

  @Get('sections/:sectionId/exams/:examId')
  @RequirePermissions('exams:read')
  @ApiOperation({ summary: 'Class performance summary: subject averages, pass rates, and students whose results dropped' })
  section(@CurrentSchoolActor() a: SchoolActor, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Param('examId', ParseUUIDPipe) examId: string) {
    return this.db.run(async (tx) => {
      if (a.userType !== 'STAFF') throw new NotFoundException('Section not found');
      const section = await tx.section.findFirst({
        where: { AND: [{ id: sectionId }, this.scope.sectionWhere(a, 'exams:read')] },
        select: { id: true, name: true, gradeId: true, academicYearId: true, grade: { select: { name: true } } },
      });
      if (!section) throw new NotFoundException('Section not found');
      const exam = await tx.exam.findFirst({ where: { id: examId, academicYearId: section.academicYearId }, select: { id: true, name: true, startDate: true, resultsPublishedAt: true } });
      if (!exam) throw new NotFoundException('Exam not found');
      const scaleFor = await this.results.curriculumScales(tx, section.academicYearId);
      const papers = await tx.examPaper.findMany({ where: { examId, gradeId: section.gradeId }, select: { id: true, maxMarks: true, passingMarks: true, subject: { select: { id: true, name: true } } }, orderBy: { subject: { name: 'asc' } } });
      const roster = await tx.enrollment.findMany({ where: { sectionId, status: 'ACTIVE' }, orderBy: { rollNumber: 'asc' }, select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true } } } });
      const ids = roster.map((r) => r.student.id);
      const marks = await tx.examMark.findMany({ where: { paperId: { in: papers.map((p) => p.id) }, studentId: { in: ids } } });

      const subjects = papers.map((p) => {
        const ms = marks.filter((m) => m.paperId === p.id && !m.isAbsent && m.marksObtained !== null).map((m) => Number(m.marksObtained));
        const scale = scaleFor(section.gradeId, p.subject.id);
        const pass = p.passingMarks ?? (scale ? (scale.passPercent / 100) * p.maxMarks : 0);
        const avg = ms.length ? ms.reduce((x, y) => x + y, 0) / ms.length : null;
        return {
          subject: p.subject, maxMarks: p.maxMarks, entered: marks.filter((m) => m.paperId === p.id).length, strength: ids.length,
          averagePercent: avg === null ? null : round1((avg / p.maxMarks) * 100),
          highest: ms.length ? Math.max(...ms) : null, lowest: ms.length ? Math.min(...ms) : null,
          passRate: ms.length ? round1((ms.filter((m) => m >= pass).length / ms.length) * 100) : null,
        };
      });

      // Previous exam in the year, to spot declining performance.
      const prev = await tx.exam.findFirst({
        where: { academicYearId: section.academicYearId, startDate: { lt: exam.startDate }, papers: { some: { gradeId: section.gradeId, marks: { some: { studentId: { in: ids } } } } } },
        orderBy: { startDate: 'desc' }, select: { id: true, name: true },
      });
      const prevMarks = prev ? await tx.examMark.findMany({ where: { paper: { examId: prev.id, gradeId: section.gradeId }, studentId: { in: ids } }, select: { studentId: true, marksObtained: true, isAbsent: true, paper: { select: { maxMarks: true } } } }) : [];
      const pct = (rows: { marksObtained: unknown; isAbsent: boolean; max: number }[]) => {
        const c = rows.filter((r) => !r.isAbsent && r.marksObtained !== null);
        const max = c.reduce((n, r) => n + r.max, 0);
        return max ? round1((c.reduce((n, r) => n + Number(r.marksObtained), 0) / max) * 100) : null;
      };
      const students = roster.map((r) => {
        const mine = marks.filter((m) => m.studentId === r.student.id).map((m) => ({ ...m, max: papers.find((p) => p.id === m.paperId)!.maxMarks }));
        const percent = pct(mine);
        const before = prev ? pct(prevMarks.filter((m) => m.studentId === r.student.id).map((m) => ({ ...m, max: m.paper.maxMarks }))) : null;
        return {
          student: { ...r.student, rollNumber: r.rollNumber }, percent, grade: this.results.grade(percent, scaleFor(section.gradeId, '')),
          previousPercent: before, change: percent !== null && before !== null ? round1(percent - before) : null,
          declining: percent !== null && before !== null && before - percent >= 10,
          subjects: Object.fromEntries(papers.map((p) => {
            const m = mine.find((x) => x.paperId === p.id);
            return [p.subject.id, m ? (m.isAbsent ? 'AB' : Number(m.marksObtained)) : null];
          })),
        };
      });
      const valid = students.map((s) => s.percent).filter((x): x is number => x !== null);
      return {
        section: { id: section.id, label: `${section.grade.name} ${section.name}` }, exam, previousExam: prev,
        classAveragePercent: valid.length ? round1(valid.reduce((x, y) => x + y, 0) / valid.length) : null,
        subjects, students,
      };
    });
  }
}
