import { Injectable } from '@nestjs/common';
import type { Tx } from '../../prisma/tenant-db.service.js';

interface Band { label: string; minPercent: number; maxPercent: number; gradePoint: number | null }
export interface Scale { id: string; name: string; bands: Band[]; passPercent: number }

export const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Turns raw marks into percentages and grades using each school's own grading
 * scales (per class-subject, falling back to the school default), and builds
 * report cards weighted by the school's exam-category weightage.
 */
@Injectable()
export class ResultsService {
  async scales(tx: Tx) {
    const rows = await tx.gradingScale.findMany({ include: { bands: true } });
    const all = new Map<string, Scale>(rows.map((s) => [s.id, {
      id: s.id, name: s.name, passPercent: Number(s.passPercent),
      bands: s.bands.map((b) => ({ label: b.label, minPercent: Number(b.minPercent), maxPercent: Number(b.maxPercent), gradePoint: b.gradePoint === null ? null : Number(b.gradePoint) })),
    }]));
    const def = rows.find((s) => s.isDefault);
    return { all, defaultScale: def ? all.get(def.id)! : null };
  }

  /** Grading scale for each (grade, subject) in a year. */
  async curriculumScales(tx: Tx, academicYearId: string) {
    const { all, defaultScale } = await this.scales(tx);
    const gs = await tx.gradeSubject.findMany({ where: { academicYearId }, select: { gradeId: true, subjectId: true, gradingScaleId: true } });
    const map = new Map<string, Scale | null>();
    for (const g of gs) map.set(`${g.gradeId}:${g.subjectId}`, g.gradingScaleId ? all.get(g.gradingScaleId) ?? null : null);
    return (gradeId: string, subjectId: string) => (map.has(`${gradeId}:${subjectId}`) ? map.get(`${gradeId}:${subjectId}`) ?? defaultScale : defaultScale);
  }

  grade(percent: number | null, scale: Scale | null) {
    if (percent === null || !scale) return null;
    const p = round1(percent);
    const band = scale.bands.find((b) => p >= b.minPercent && p <= b.maxPercent)
      ?? [...scale.bands].sort((x, y) => y.minPercent - x.minPercent).find((b) => p >= b.minPercent);
    return band ? { label: band.label, gradePoint: band.gradePoint } : null;
  }

  /** One student's marks per exam (only exams passed in `examIds`), plus a weighted report card. */
  async studentResults(tx: Tx, studentId: string, academicYearId: string, gradeId: string, sectionId: string | null, examIds: string[]) {
    const scaleFor = await this.curriculumScales(tx, academicYearId);
    const exams = await tx.exam.findMany({
      where: { id: { in: examIds } }, orderBy: { startDate: 'asc' },
      select: {
        id: true, name: true, startDate: true, endDate: true, resultsPublishedAt: true,
        category: { select: { id: true, name: true, code: true, weightage: true, isInternal: true } },
        papers: {
          where: { gradeId }, orderBy: { subject: { name: 'asc' } },
          select: {
            id: true, maxMarks: true, passingMarks: true, date: true, subject: { select: { id: true, name: true, code: true, type: true } },
            marks: { where: { studentId }, select: { marksObtained: true, isAbsent: true, remark: true } },
          },
        },
      },
    });
    // Class averages per paper (aggregate only, never classmates' names or marks).
    const classAvg = sectionId
      ? await tx.examMark.groupBy({
        by: ['paperId'], _avg: { marksObtained: true },
        where: { paperId: { in: exams.flatMap((e) => e.papers.map((p) => p.id)) }, isAbsent: false, student: { enrollments: { some: { sectionId, status: 'ACTIVE' } } } },
      })
      : [];

    const examResults = exams.map((e) => {
      const subjects = e.papers.map((p) => {
        const m = p.marks[0];
        const scale = scaleFor(gradeId, p.subject.id);
        const marks = m && !m.isAbsent && m.marksObtained !== null ? Number(m.marksObtained) : null;
        const percent = marks !== null ? round1((marks / p.maxMarks) * 100) : null;
        const passMark = p.passingMarks ?? (scale ? (scale.passPercent / 100) * p.maxMarks : null);
        const avg = classAvg.find((c) => c.paperId === p.id)?._avg.marksObtained;
        return {
          paperId: p.id, subject: p.subject, maxMarks: p.maxMarks, marks, isAbsent: m?.isAbsent ?? false, entered: Boolean(m), remark: m?.remark ?? null,
          percent, grade: this.grade(percent, scale), passed: marks === null || passMark === null ? null : marks >= passMark,
          classAveragePercent: avg !== null && avg !== undefined ? round1((Number(avg) / p.maxMarks) * 100) : null,
        };
      });
      const counted = subjects.filter((s) => s.entered);
      const max = counted.reduce((n, s) => n + s.maxMarks, 0);
      const got = counted.reduce((n, s) => n + (s.marks ?? 0), 0);
      const percent = max ? round1((got / max) * 100) : null;
      return {
        exam: { id: e.id, name: e.name, startDate: e.startDate, endDate: e.endDate, published: Boolean(e.resultsPublishedAt), category: { ...e.category, weightage: Number(e.category.weightage) } },
        subjects, total: { marks: got, maxMarks: max, percent, grade: this.grade(percent, scaleFor(gradeId, '')) },
        allPassed: counted.length ? counted.every((s) => s.passed !== false) : null,
      };
    });

    // Report card: each subject's percentage across exams, weighted by category weightage.
    const subjectMap = new Map<string, { subject: { id: string; name: string; code: string; type: string }; parts: { examId: string; exam: string; percent: number; weight: number }[] }>();
    for (const r of examResults) {
      for (const s of r.subjects) {
        if (s.percent === null && !s.isAbsent) continue;
        const cur = subjectMap.get(s.subject.id) ?? { subject: s.subject, parts: [] };
        cur.parts.push({ examId: r.exam.id, exam: r.exam.name, percent: s.percent ?? 0, weight: r.exam.category.weightage });
        subjectMap.set(s.subject.id, cur);
      }
    }
    const reportSubjects = [...subjectMap.values()].map(({ subject, parts }) => {
      const w = parts.reduce((n, p) => n + p.weight, 0);
      const percent = round1(w > 0 ? parts.reduce((n, p) => n + p.percent * p.weight, 0) / w : parts.reduce((n, p) => n + p.percent, 0) / parts.length);
      return { subject, parts, percent, grade: this.grade(percent, scaleFor(gradeId, subject.id)) };
    }).sort((x, y) => x.subject.name.localeCompare(y.subject.name));
    const overall = reportSubjects.length ? round1(reportSubjects.reduce((n, s) => n + s.percent, 0) / reportSubjects.length) : null;
    return {
      exams: examResults,
      reportCard: { subjects: reportSubjects, overallPercent: overall, overallGrade: this.grade(overall, scaleFor(gradeId, '')) },
    };
  }
}
