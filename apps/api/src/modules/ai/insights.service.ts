import { Injectable } from '@nestjs/common';
import { addDays, isoDate } from '../../common/dates.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import { tally } from '../attendance/attendance.service.js';
import { assess, classHighlights, DEFAULT_RULES, mean, type ClassFacts, type ExamResult, type InsightRules, type StudentFacts } from './insights.js';

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface SectionInsights {
  section: { id: string; name: string; grade: string; academicYear: string };
  rules: InsightRules;
  summary: ClassFacts;
  highlights: string[];
  students: (StudentFacts & { flags: ReturnType<typeof assess>['flags']; level: ReturnType<typeof assess>['level']; score: number })[];
}

/** Gathers one section's attendance, marks and homework and applies the insight rules. */
@Injectable()
export class InsightsService {
  async forSection(tx: Tx, sectionId: string, today: Date, shortagePercent: number): Promise<SectionInsights | null> {
    const section = await tx.section.findUnique({
      where: { id: sectionId },
      select: { id: true, name: true, gradeId: true, academicYearId: true, grade: { select: { name: true } }, academicYear: { select: { name: true } } },
    });
    if (!section) return null;
    const rules: InsightRules = { ...DEFAULT_RULES, attendanceShortagePercent: shortagePercent };
    const enrollments = await tx.enrollment.findMany({
      where: { sectionId, status: 'ACTIVE' },
      select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: [{ rollNumber: 'asc' }, { student: { firstName: 'asc' } }],
    });
    const ids = enrollments.map((e) => e.student.id);
    const since = addDays(today, -30);

    // Attendance: every roll call of this section this year.
    const records = await tx.attendanceRecord.findMany({
      where: { studentId: { in: ids }, session: { sectionId, date: { lte: today } } },
      select: { studentId: true, status: true, session: { select: { date: true } } },
    });
    const att = new Map<string, { recent: string[]; year: string[] }>();
    for (const r of records) {
      const a = att.get(r.studentId) ?? { recent: [], year: [] };
      a.year.push(r.status);
      if (r.session.date >= since) a.recent.push(r.status);
      att.set(r.studentId, a);
    }

    // Exams: this class's papers in this academic year, with each student's marks.
    const exams = await tx.exam.findMany({
      where: { academicYearId: section.academicYearId, papers: { some: { gradeId: section.gradeId } } },
      orderBy: { startDate: 'asc' },
      select: {
        id: true, name: true, startDate: true,
        papers: {
          where: { gradeId: section.gradeId },
          select: { maxMarks: true, passingMarks: true, subject: { select: { name: true } }, marks: { where: { studentId: { in: ids } }, select: { studentId: true, marksObtained: true, isAbsent: true } } },
        },
      },
    });
    const examResults = new Map<string, ExamResult[]>();
    for (const e of exams) {
      for (const id of ids) {
        let got = 0, max = 0, failed = 0, papers = 0;
        for (const p of e.papers) {
          const m = p.marks.find((x) => x.studentId === id);
          if (!m) continue;
          papers++;
          max += p.maxMarks;
          const v = m.isAbsent || m.marksObtained === null ? 0 : Number(m.marksObtained);
          got += v;
          if (p.passingMarks !== null && v < p.passingMarks) failed++;
        }
        if (!papers) continue;
        const list = examResults.get(id) ?? [];
        list.push({ examId: e.id, name: e.name, startDate: isoDate(e.startDate), percent: max ? round1((got / max) * 100) : null, failedPapers: failed, papers });
        examResults.set(id, list);
      }
    }

    // Homework that was due by now, and what each student handed in.
    const homework = await tx.homework.findMany({ where: { sectionId, dueAt: { lte: new Date() }, allowSubmissions: true }, select: { id: true } });
    const subs = await tx.homeworkSubmission.findMany({ where: { homeworkId: { in: homework.map((h) => h.id) }, studentId: { in: ids } }, select: { studentId: true, status: true } });

    const students = enrollments.map((e) => {
      const a = att.get(e.student.id) ?? { recent: [], year: [] };
      const recent = tally(a.recent);
      const year = tally(a.year);
      const mine = subs.filter((s) => s.studentId === e.student.id);
      const facts: StudentFacts = {
        studentId: e.student.id, name: `${e.student.firstName} ${e.student.lastName}`.trim(), rollNumber: e.rollNumber,
        attendance: { recentPercent: recent.percent, recentDays: recent.total, yearPercent: year.percent, yearDays: year.total },
        exams: examResults.get(e.student.id) ?? [],
        homework: { due: homework.length, submitted: mine.length, late: mine.filter((s) => s.status === 'LATE').length },
      };
      return { ...facts, ...assess(facts, rules) };
    });

    const latestExam = [...exams].reverse().find((e) => e.papers.some((p) => p.marks.length));
    const summary: ClassFacts = {
      className: `${section.grade.name} ${section.name}`,
      students: students.length,
      averageAttendance: mean(students.map((s) => s.attendance.yearPercent)),
      latestExam: latestExam ? {
        name: latestExam.name,
        averagePercent: mean(students.map((s) => s.exams.find((x) => x.examId === latestExam.id)?.percent ?? null)),
        subjects: latestExam.papers.map((p) => ({
          subject: p.subject.name,
          averagePercent: mean(p.marks.map((m) => (m.isAbsent || m.marksObtained === null ? 0 : round1((Number(m.marksObtained) / p.maxMarks) * 100)))),
        })),
      } : null,
      homeworkCompletion: homework.length && students.length ? round1((subs.length / (homework.length * students.length)) * 100) : null,
      flagged: { high: students.filter((s) => s.level === 'HIGH').length, medium: students.filter((s) => s.level === 'MEDIUM').length },
    };
    students.sort((x, y) => y.score - x.score || (x.rollNumber ?? 999) - (y.rollNumber ?? 999));
    return {
      section: { id: section.id, name: section.name, grade: section.grade.name, academicYear: section.academicYear.name },
      rules, summary, highlights: classHighlights(summary, rules), students,
    };
  }
}

/**
 * Facts for the language model with names replaced by labels (S1, S2, …). The
 * model never sees a student's name; the labels are swapped back afterwards.
 */
export function anonymise(ins: SectionInsights) {
  const flagged = ins.students.filter((s) => s.level !== 'LOW');
  const labels = new Map(flagged.map((s, i) => [`S${i + 1}`, s.name]));
  return {
    facts: {
      class: ins.summary.className, students: ins.summary.students, averageAttendancePercent: ins.summary.averageAttendance,
      latestExam: ins.summary.latestExam, homeworkCompletionPercent: ins.summary.homeworkCompletion,
      attendanceThresholdPercent: ins.rules.attendanceShortagePercent,
      flaggedStudents: flagged.map((s, i) => ({ label: `S${i + 1}`, level: s.level, concerns: s.flags.map((f) => f.detail) })),
    },
    restore: (text: string) => text.replace(/\bS(\d{1,3})\b/g, (m) => labels.get(m) ?? m),
  };
}
