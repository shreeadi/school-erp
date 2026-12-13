/**
 * Synthetic portal data (phase 2) for one demo school: bell schedule and
 * timetables, about five weeks of attendance, homework with submissions, study
 * materials with small generated PDFs, exams with marks, announcements, events,
 * leave applications and teacher remarks. Dates are relative to "today" in the
 * school's time zone so the demo always looks current.
 */
import { fakerEN_IN as faker } from '@faker-js/faker';
import { CHAPTER_NOTES } from './seed-notes.js';
import { createHash } from 'node:crypto';

type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type TenantDb = import('../src/prisma/tenant-db.service.js').TenantDb;
type StorageService = import('../src/modules/storage/storage.service.js').StorageService;

const DAY = 86_400_000;
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const addDays = (x: Date, n: number) => new Date(x.getTime() + n * DAY);
const weekday = (x: Date) => (x.getUTCDay() === 0 ? 7 : x.getUTCDay());

function todayIn(tz: string) {
  return d(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
}

/** A small, valid one-page PDF with the given lines of text. */
export function makePdf(title: string, lines: string[]) {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');
  const text = [`BT /F1 18 Tf 56 780 Td (${esc(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 11 Tf 56 ${740 - i * 18} Td (${esc(l)}) Tj ET`)].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const PERIODS = [
  { name: 'Period 1', startTime: '08:40', endTime: '09:20' },
  { name: 'Period 2', startTime: '09:20', endTime: '10:00' },
  { name: 'Short break', startTime: '10:00', endTime: '10:15', isBreak: true },
  { name: 'Period 3', startTime: '10:15', endTime: '10:55' },
  { name: 'Period 4', startTime: '10:55', endTime: '11:35' },
  { name: 'Lunch', startTime: '11:35', endTime: '12:15', isBreak: true },
  { name: 'Period 5', startTime: '12:15', endTime: '12:55' },
  { name: 'Period 6', startTime: '12:55', endTime: '13:35' },
  { name: 'Period 7', startTime: '13:35', endTime: '14:15' },
  { name: 'Period 8', startTime: '14:15', endTime: '14:55' },
];

const CHAPTERS: Record<string, string[]> = {
  ENG: ['Reading comprehension', 'Grammar: tenses', 'Letter writing', 'Poetry'],
  L2: ['Vocabulary', 'Grammar', 'Prose', 'Composition'],
  MATH: ['Number systems', 'Fractions and decimals', 'Algebra basics', 'Geometry', 'Data handling'],
  EVS: ['Plants around us', 'Water', 'Our neighbourhood', 'Food we eat'],
  SCI: ['Motion', 'Cells', 'Chemical reactions', 'Light', 'Electricity'],
  SST: ['Maps and globes', 'Our constitution', 'Resources', 'Medieval India'],
  COMP: ['Computer basics', 'Word processing', 'Spreadsheets', 'Scratch programming'],
};

const HOMEWORK_TASKS: Record<string, string[]> = {
  ENG: ['Write a paragraph on your favourite festival', 'Read the chapter and answer questions 1 to 5', 'Make sentences using the new words'],
  L2: ['Write ten new words with their meanings', 'Read the lesson aloud and write a summary'],
  MATH: ['Solve exercise 3.2, questions 1 to 10', 'Practice worksheet on fractions', 'Word problems from the textbook'],
  EVS: ['Draw and label the parts of a plant', 'List five ways to save water at home'],
  SCI: ['Answer the back exercise questions', 'Draw a labelled diagram from the chapter', 'Write the observations of today\'s activity'],
  SST: ['Mark the states and capitals on a political map', 'Write short notes on the given terms'],
  COMP: ['Type a one-page letter and format it', 'Make a table of your weekly timetable'],
};

export async function seedPortals(db: TenantDb, storage: StorageService, schoolId: string, seed: number, timezone: string) {
  faker.seed(seed);
  const today = todayIn(timezone);

  await db.runFor(schoolId, async (tx: Tx) => {
    if (await tx.period.count()) return;
    const year = await tx.academicYear.findFirstOrThrow({ where: { isCurrent: true } });
    const periods = [];
    for (const [i, p] of PERIODS.entries()) periods.push(await tx.period.create({ data: { schoolId, sortOrder: i + 1, isBreak: false, ...p } }));
    const teaching = periods.filter((p) => !p.isBreak);

    const sections = await tx.section.findMany({
      where: { academicYearId: year.id },
      include: { grade: true, teachingAssignments: { include: { subject: true } }, classTeacher: { include: { user: true } } },
      orderBy: [{ grade: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    const curriculum = await tx.gradeSubject.findMany({ where: { academicYearId: year.id }, include: { subject: true } });

    // ── Timetables: greedy fill, never double-booking a teacher ──
    const busy = new Set<string>();
    const entries: { schoolId: string; academicYearId: string; sectionId: string; dayOfWeek: number; periodId: string; subjectId: string; staffId: string | null; room: string | null }[] = [];
    for (const s of sections) {
      const pool: { subjectId: string; staffId: string | null }[] = [];
      for (const gs of curriculum.filter((c) => c.gradeId === s.gradeId)) {
        const ta = s.teachingAssignments.find((t) => t.subjectId === gs.subjectId);
        for (let k = 0; k < (gs.periodsPerWeek ?? 4); k++) pool.push({ subjectId: gs.subjectId, staffId: ta?.staffId ?? null });
      }
      const slots = [];
      for (let day = 1; day <= 6; day++) for (const p of teaching) slots.push({ day, periodId: p.id });
      faker.helpers.shuffle(pool, { inplace: true });
      const perDay = new Map<string, number>();
      for (const slot of slots) {
        const idx = pool.findIndex((x) => !busy.has(`${x.staffId}:${slot.day}:${slot.periodId}`) && (perDay.get(`${slot.day}:${x.subjectId}`) ?? 0) < 2);
        if (idx < 0) continue;
        const [x] = pool.splice(idx, 1);
        if (x.staffId) busy.add(`${x.staffId}:${slot.day}:${slot.periodId}`);
        perDay.set(`${slot.day}:${x.subjectId}`, (perDay.get(`${slot.day}:${x.subjectId}`) ?? 0) + 1);
        entries.push({ schoolId, academicYearId: year.id, sectionId: s.id, dayOfWeek: slot.day, periodId: slot.periodId, subjectId: x.subjectId, staffId: x.staffId, room: s.room });
      }
    }
    await tx.timetableEntry.createMany({ data: entries });

    // ── Students per section, with a stable "attendance habit" and "ability" each ──
    const enrollments = await tx.enrollment.findMany({ where: { academicYearId: year.id, status: 'ACTIVE' }, select: { studentId: true, sectionId: true } });
    const bySection = new Map<string, string[]>();
    for (const e of enrollments) bySection.set(e.sectionId, [...(bySection.get(e.sectionId) ?? []), e.studentId]);
    const habit = new Map<string, number>();
    const ability = new Map<string, number>();
    for (const e of enrollments) {
      habit.set(e.studentId, faker.helpers.weightedArrayElement([{ weight: 80, value: faker.number.float({ min: 0.9, max: 0.995 }) }, { weight: 15, value: faker.number.float({ min: 0.78, max: 0.9 }) }, { weight: 5, value: faker.number.float({ min: 0.6, max: 0.74 }) }]));
      ability.set(e.studentId, faker.number.float({ min: 0.45, max: 0.95 }));
    }

    // ── Leave: an approved past leave and a pending future one for the demo parent's first child ──
    const parentUser = await tx.user.findFirst({ where: { userType: 'GUARDIAN', email: { startsWith: 'parent@' } }, include: { guardian: { include: { students: true } } } });
    const leaveDays = new Set<string>();
    if (parentUser?.guardian?.students.length) {
      const child = parentUser.guardian.students[0].studentId;
      const from = addDays(today, -9);
      const approved = await tx.studentLeaveRequest.create({ data: { schoolId, studentId: child, fromDate: from, toDate: addDays(from, 1), reason: 'Family function out of town', requestedById: parentUser.id, status: 'APPROVED', reviewedAt: addDays(from, -2), reviewNote: 'Approved. Please complete the missed classwork.' } });
      for (let i = 0; i < 2; i++) leaveDays.add(`${child}:${iso(addDays(approved.fromDate, i))}`);
      await tx.studentLeaveRequest.create({ data: { schoolId, studentId: child, fromDate: addDays(today, 4), toDate: addDays(today, 5), reason: 'Medical appointment', requestedById: parentUser.id } });
      // The reviewer is the class teacher.
      const enr = await tx.enrollment.findFirst({ where: { studentId: child, academicYearId: year.id }, include: { section: { include: { classTeacher: true } } } });
      if (enr?.section.classTeacher) await tx.studentLeaveRequest.update({ where: { id: approved.id }, data: { reviewedById: enr.section.classTeacher.userId } });
    }

    // ── Attendance: daily roll call by the class teacher for the last five weeks (not today) ──
    const start = new Date(Math.max(addDays(today, -35).getTime(), year.startDate.getTime()));
    const records: { schoolId: string; sessionId: string; studentId: string; status: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' }[] = [];
    for (let day = start; day < today && day <= year.endDate; day = addDays(day, 1)) {
      if (weekday(day) === 7) continue;
      for (const s of sections) {
        if (!s.classTeacher) continue;
        const session = await tx.attendanceSession.create({ data: { schoolId, sectionId: s.id, date: day, markedById: s.classTeacher.userId } });
        for (const studentId of bySection.get(s.id) ?? []) {
          const r = faker.number.float();
          const status = leaveDays.has(`${studentId}:${iso(day)}`) ? 'EXCUSED' : r < habit.get(studentId)! ? (r > habit.get(studentId)! - 0.03 ? 'LATE' : 'PRESENT') : 'ABSENT';
          records.push({ schoolId, sessionId: session.id, studentId, status });
        }
      }
    }
    for (let i = 0; i < records.length; i += 5000) await tx.attendanceRecord.createMany({ data: records.slice(i, i + 5000) });

    // ── Homework: one finished (graded or waiting) and one upcoming per subject, for four subjects a section ──
    const studentUsers = new Map((await tx.student.findMany({ where: { userId: { not: null } }, select: { id: true, userId: true } })).map((s) => [s.id, s.userId!]));
    for (const s of sections) {
      const tas = s.teachingAssignments.filter((t) => HOMEWORK_TASKS[t.subject.code]).slice(0, 4);
      for (const [n, t] of tas.entries()) {
        const tasks = HOMEWORK_TASKS[t.subject.code];
        const past = await tx.homework.create({
          data: {
            schoolId, academicYearId: year.id, sectionId: s.id, subjectId: t.subjectId, createdById: t.staffId,
            title: tasks[n % tasks.length], instructions: 'Complete this in your notebook and upload a photo or a typed copy. Write your name and roll number at the top.',
            assignedOn: addDays(today, -10 - n), dueAt: new Date(addDays(today, -4 - n).getTime() + 12.5 * 3600_000), maxMarks: 10,
          },
        });
        const graded = n % 2 === 0;
        const subs = [];
        for (const studentId of bySection.get(s.id) ?? []) {
          if (faker.number.float() > 0.85 && !studentUsers.has(studentId)) continue;
          const late = faker.number.float() < 0.1;
          const marks = Math.round(10 * Math.min(1, ability.get(studentId)! + faker.number.float({ min: -0.1, max: 0.15 })));
          subs.push({
            schoolId, homeworkId: past.id, studentId, text: 'Done. Please see my answers.', status: graded ? 'GRADED' as const : late ? 'LATE' as const : 'SUBMITTED' as const,
            submittedAt: new Date(past.dueAt.getTime() + (late ? 1 : -1) * faker.number.int({ min: 1, max: 40 }) * 3600_000),
            marks: graded ? marks : null, feedback: graded ? faker.helpers.arrayElement(['Well done.', 'Good effort. Check your spellings.', 'Neat work.', 'Show all the steps next time.']) : null,
            gradedById: graded ? t.staffId : null, gradedAt: graded ? addDays(past.dueAt, 2) : null,
          });
        }
        await tx.homeworkSubmission.createMany({ data: subs });
        await tx.homework.create({
          data: {
            schoolId, academicYearId: year.id, sectionId: s.id, subjectId: t.subjectId, createdById: t.staffId,
            title: tasks[(n + 1) % tasks.length], instructions: 'Due by the date shown. You can submit online or hand in your notebook.',
            assignedOn: addDays(today, -1), dueAt: new Date(addDays(today, 2 + n).getTime() + 12.5 * 3600_000), maxMarks: n % 2 === 0 ? 10 : null,
          },
        });
      }
    }

    // ── Study materials, shared with every section of a class, with a generated PDF ──
    const grades = [...new Map(sections.map((s) => [s.gradeId, s.grade])).values()];
    for (const g of grades) {
      const gSections = sections.filter((s) => s.gradeId === g.id);
      for (const gs of curriculum.filter((c) => c.gradeId === g.id && CHAPTERS[c.subject.code])) {
        const teacher = gSections[0].teachingAssignments.find((t) => t.subjectId === gs.subjectId);
        if (!teacher) continue;
        const teacherUser = await tx.staffProfile.findUniqueOrThrow({ where: { id: teacher.staffId }, select: { userId: true } });
        for (const chapter of CHAPTERS[gs.subject.code].slice(0, 2)) {
          const title = `${chapter}: notes`;
          const m = await tx.studyMaterial.create({
            data: {
              schoolId, academicYearId: year.id, gradeId: g.id, subjectId: gs.subjectId, chapter, title, createdById: teacher.staffId,
              description: `Class notes for ${g.name} ${gs.subject.name}, chapter "${chapter}".`,
              sections: { createMany: { data: gSections.map((s) => ({ sectionId: s.id })) } },
            },
          });
          const notes = CHAPTER_NOTES[chapter] ?? ['1. Read the chapter once before class.', '2. Note down new words and their meanings.', '3. Try the solved examples, then the exercise.'];
          const pdf = makePdf(`${gs.subject.name}: ${chapter}`, [`${g.name}, academic year ${year.name}`, '', 'Key points', ...notes, '', 'This is synthetic demo content.']);
          const key = storage.newKey(schoolId, 'pdf');
          await storage.put(key, pdf, 'application/pdf');
          await tx.storedFile.create({ data: { schoolId, storageKey: key, originalName: `${gs.subject.code}-${chapter.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`, contentType: 'application/pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), uploadedById: teacherUser.userId, materialId: m.id } });
        }
      }
    }

    // ── Exams ──
    const cats = await tx.examCategory.findMany({ orderBy: { sortOrder: 'asc' } });
    const internal = cats.find((c) => c.isInternal) ?? cats[0];
    const terms = cats.filter((c) => !c.isInternal);
    const mid = terms[0] ?? cats[0];
    const fin = terms[terms.length - 1] ?? cats[0];
    const plan = [
      { name: 'Unit Test 1', cat: internal, start: d(`${year.startDate.getUTCFullYear()}-07-13`), publish: true, marks: 'all' as const },
      { name: 'Half-Yearly Examination', cat: mid, start: d(`${year.startDate.getUTCFullYear()}-09-21`), publish: true, marks: 'all' as const },
      { name: 'Unit Test 2', cat: internal, start: addDays(today, -8), publish: false, marks: 'some' as const },
      { name: 'Annual Examination', cat: fin, start: d(`${year.endDate.getUTCFullYear()}-02-22`), publish: false, marks: 'none' as const },
    ].filter((p) => p.start >= year.startDate && p.start <= year.endDate);
    for (const p of plan) {
      const examSubjects = (gradeId: string) => curriculum.filter((c) => c.gradeId === gradeId && c.subject.type !== 'CO_SCHOLASTIC');
      const maxDays = Math.max(...grades.map((g) => examSubjects(g.id).length));
      const days: Date[] = [];
      for (let x = p.start; days.length < maxDays; x = addDays(x, 1)) if (weekday(x) !== 7) days.push(x);
      const exam = await tx.exam.create({
        data: {
          schoolId, academicYearId: year.id, examCategoryId: p.cat.id, name: p.name, startDate: days[0], endDate: days[days.length - 1],
          schedulePublished: true, resultsPublishedAt: p.publish ? addDays(days[days.length - 1], 14) : null,
        },
      });
      for (const g of grades) {
        for (const [i, gs] of examSubjects(g.id).entries()) {
          const paper = await tx.examPaper.create({
            data: { schoolId, examId: exam.id, gradeId: g.id, subjectId: gs.subjectId, date: days[i], startTime: '09:30', durationMins: p.cat.defaultMaxMarks > 50 ? 180 : 60, maxMarks: p.cat.defaultMaxMarks, passingMarks: p.cat.passingMarks },
          });
          if (p.marks === 'none' || paper.date >= today) continue;
          for (const s of sections.filter((x) => x.gradeId === g.id)) {
            // Unit Test 2: the first section of each class still has marks to enter.
            if (p.marks === 'some' && s.name === 'A') continue;
            const enterer = s.teachingAssignments.find((t) => t.subjectId === gs.subjectId);
            const enteredById = enterer ? (await tx.staffProfile.findUniqueOrThrow({ where: { id: enterer.staffId }, select: { userId: true } })).userId : s.classTeacher!.userId;
            const rows = (bySection.get(s.id) ?? []).map((studentId) => {
              const absent = faker.number.float() < 0.02;
              const pct = Math.min(1, Math.max(0.12, ability.get(studentId)! + faker.number.float({ min: -0.15, max: 0.12 }) + (p.name === 'Half-Yearly Examination' ? -0.03 : 0)));
              return { schoolId, paperId: paper.id, studentId, isAbsent: absent, marksObtained: absent ? null : Math.round(pct * paper.maxMarks * 2) / 2, enteredById };
            });
            await tx.examMark.createMany({ data: rows });
          }
        }
      }
    }

    // ── Announcements and events ──
    const admin = await tx.user.findFirstOrThrow({ where: { email: { startsWith: 'admin@' } } });
    const principal = await tx.user.findFirst({ where: { email: { startsWith: 'principal@' } } }) ?? admin;
    const ann = [
      { title: 'Welcome to the new student and parent portal', body: 'Homework, attendance, results, timetables and study materials are now online. Parents can apply for leave from the portal.', audience: 'EVERYONE' as const, isPinned: true, by: principal.id, ago: 6 },
      { title: 'Parent-teacher meeting', body: 'Meet your child\'s class teacher to discuss progress in the Half-Yearly Examination and Unit Test 2. Timings: 9:00 AM to 1:00 PM.', audience: 'GUARDIANS' as const, eventDate: addDays(today, 11), by: principal.id, ago: 2 },
      { title: 'Annual Day rehearsals', body: 'Students taking part in the Annual Day programme will stay back until 4:30 PM on rehearsal days.', audience: 'STUDENTS_AND_GUARDIANS' as const, eventDate: addDays(today, 18), by: admin.id, ago: 3 },
      { title: 'Winter holidays', body: 'The school will remain closed for winter holidays. Classes resume after the break as per the academic calendar.', audience: 'EVERYONE' as const, eventDate: addDays(today, 17 + ((7 - weekday(addDays(today, 17))) % 7)), by: admin.id, ago: 1 },
      { title: 'Staff meeting on Friday', body: 'All teaching staff: meeting in the conference room after school to review Unit Test 2 marks entry.', audience: 'STAFF' as const, by: principal.id, ago: 1 },
      { title: 'Science exhibition: call for projects', body: 'Students of Classes 6 to 10 can register projects with their science teacher by the end of the month.', audience: 'STUDENTS' as const, gradeIds: grades.filter((g) => g.sortOrder >= 6).map((g) => g.id), by: admin.id, ago: 4 },
    ];
    for (const a of ann) {
      await tx.announcement.create({ data: { schoolId, title: a.title, body: a.body, audience: a.audience, isPinned: a.isPinned ?? false, eventDate: a.eventDate ?? null, gradeIds: a.gradeIds ?? [], publishedAt: addDays(new Date(), -a.ago), createdById: a.by } });
    }
    // A class teacher's note to their own class.
    const demoSection = sections.find((s) => s.classTeacher?.user.email.startsWith('teacher@')) ?? sections[0];
    if (demoSection.classTeacher) {
      await tx.announcement.create({ data: { schoolId, title: `${demoSection.grade.name} ${demoSection.name}: bring your art kit`, body: 'Please send crayons and a drawing book on Thursday for the art activity.', audience: 'STUDENTS_AND_GUARDIANS', sectionIds: [demoSection.id], createdById: demoSection.classTeacher.userId, publishedAt: addDays(new Date(), -1) } });
    }

    // ── Remarks for the demo student ──
    const demoStudent = await tx.student.findFirst({ where: { user: { email: { startsWith: 'student@' } } }, include: { enrollments: { include: { section: { include: { teachingAssignments: true } } } } } });
    const ta = demoStudent?.enrollments[0]?.section.teachingAssignments ?? [];
    if (demoStudent && ta.length >= 2) {
      await tx.studentRemark.createMany({ data: [
        { schoolId, studentId: demoStudent.id, staffId: ta[0].staffId, subjectId: ta[0].subjectId, category: 'ACHIEVEMENT', text: 'Excellent participation in the class debate. Keep it up!', sharedWithFamily: true, createdAt: addDays(new Date(), -12) },
        { schoolId, studentId: demoStudent.id, staffId: ta[1].staffId, subjectId: ta[1].subjectId, category: 'ACADEMIC', text: 'Needs more practice with word problems. Extra worksheets have been shared.', sharedWithFamily: true, createdAt: addDays(new Date(), -5) },
        { schoolId, studentId: demoStudent.id, staffId: ta[1].staffId, subjectId: ta[1].subjectId, category: 'SUPPORT_NEEDED', text: 'Consider a short remedial session before the Annual Examination.', sharedWithFamily: false, createdAt: addDays(new Date(), -5) },
      ] });
    }
  }, { timeoutMs: 600_000 });
}
