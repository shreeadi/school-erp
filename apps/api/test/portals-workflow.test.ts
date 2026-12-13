import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildClass, Client, loginAs, provisionSchool, startServer, todayIst, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Phase 2 (portals) end to end in a freshly provisioned school, so every number
 * can be checked exactly: bell schedule and timetable clashes, period-wise
 * attendance, reports, leave on the roll, homework and material edits, file
 * ownership, the full exam cycle with a weighted report card, class results,
 * targeted notices and the dashboards. The seeded-data suite (portals.test.ts)
 * covers access rules against the demo schools.
 */
let s: TestServer;
let school: FreshSchool;
let cls: Awaited<ReturnType<typeof buildClass>>;
let sectionB: string;
let subjectId: string; // Mathematics, taught in A by `subj`
let subj: Client; // subject teacher of Mathematics in section A
let subjStaffId: string;
let other: Client; // a teacher with no link to section A
let otherStaffId: string;
const stamp = uniqueStamp().toLowerCase();
const today = todayIst();
const isoWeekday = (d: string) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };

async function newTeacher(name: string) {
  const email = `${name}.${stamp}@${school.code.toLowerCase()}.test`;
  const r = await school.admin.post('/staff', { fullName: `${name} ${stamp}`, email, employeeCode: `${name.slice(0, 3)}${stamp}`.slice(0, 20), designation: 'TGT', staffType: 'TEACHING' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client: await loginAs(s.base, school.code, email, r.body.temporaryPassword), staffId: r.body.staff.id as string };
}

before(async () => {
  s = await startServer();
  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 3 });
  const a = school.admin;
  const math = await a.post('/academics/subjects', { code: 'MATH', name: 'Mathematics' });
  const eng = await a.post('/academics/subjects', { code: 'ENG', name: 'English' });
  subjectId = math.body.id;
  await a.put('/academics/curriculum', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, subjects: [{ subjectId }, { subjectId: eng.body.id }] });
  sectionB = (await a.post('/academics/sections', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'B' })).body.id;
  const t1 = await newTeacher('maths');
  subj = t1.client; subjStaffId = t1.staffId;
  const t2 = await newTeacher('other');
  other = t2.client; otherStaffId = t2.staffId;
  assert.equal((await a.post(`/staff/${subjStaffId}/assignments`, { sectionId: cls.sectionId, subjectId })).status, 201);
  assert.equal((await a.post(`/staff/${otherStaffId}/assignments`, { sectionId: sectionB, subjectId: eng.body.id })).status, 201);
});
after(async () => { await s.app.close(); });

describe('bell schedule and timetable', () => {
  let p1: string;
  let brk: string;

  it('validates periods and refuses deleting one in use', async () => {
    assert.equal((await school.admin.post('/timetable/periods', { name: 'Bad', startTime: '09:00', endTime: '08:00', sortOrder: 1 })).status, 400);
    assert.equal((await school.admin.post('/timetable/periods', { name: 'Bad', startTime: '9am', endTime: '10am', sortOrder: 1 })).status, 400);
    const r = await school.admin.post('/timetable/periods', { name: 'Period 1', startTime: '08:00', endTime: '08:40', sortOrder: 1 });
    assert.equal(r.status, 201);
    p1 = r.body.id;
    brk = (await school.admin.post('/timetable/periods', { name: 'Break', startTime: '10:00', endTime: '10:15', sortOrder: 3, isBreak: true })).body.id;
    assert.equal((await school.admin.patch(`/timetable/periods/${p1}`, { endTime: '07:00' })).status, 400);
    assert.equal((await cls.teacher.post('/timetable/periods', { name: 'X', startTime: '11:00', endTime: '11:40', sortOrder: 4 })).status, 403);
  });

  it('fills a slot with the assigned subject teacher, and refuses teacher and room clashes', async () => {
    const day = isoWeekday(today);
    const set = await school.admin.put(`/timetable/sections/${cls.sectionId}/slots`, { dayOfWeek: day, periodId: p1, subjectId, room: 'Lab 1' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.staff.id, subjStaffId, 'defaults to the teacher assigned to that subject and section');
    const teacherClash = await school.admin.put(`/timetable/sections/${sectionB}/slots`, { dayOfWeek: day, periodId: p1, subjectId, staffId: subjStaffId });
    assert.equal(teacherClash.status, 409);
    const roomClash = await school.admin.put(`/timetable/sections/${sectionB}/slots`, { dayOfWeek: day, periodId: p1, subjectId, staffId: otherStaffId, room: 'lab 1' });
    assert.equal(roomClash.status, 409, 'the same room cannot hold two classes in one period');
    assert.equal((await school.admin.put(`/timetable/sections/${sectionB}/slots`, { dayOfWeek: day, periodId: p1, subjectId, staffId: otherStaffId, room: 'Room 2' })).status, 200);
    assert.equal((await school.admin.put(`/timetable/sections/${cls.sectionId}/slots`, { dayOfWeek: day, periodId: brk, subjectId })).status, 400, 'no classes in a break');
    assert.equal((await school.admin.req('DELETE', `/api/v1/timetable/periods/${p1}`)).status, 409);
    assert.equal((await school.admin.patch(`/timetable/periods/${p1}`, { isBreak: true })).status, 409);
  });

  it('shows each person the right timetable', async () => {
    const mine = (await subj.get('/timetable/staff/me')).body;
    assert.equal(mine.entries.length, 1);
    const forChild = (await cls.students[0].parent.get(`/timetable/students/${cls.students[0].id}`)).body;
    assert.equal(forChild.entries[0].subject.id, subjectId);
    assert.equal((await cls.students[0].parent.get(`/timetable/sections/${sectionB}`)).status, 404);
    // Clearing a slot.
    assert.equal((await school.admin.put(`/timetable/sections/${sectionB}/slots`, { dayOfWeek: isoWeekday(today), periodId: p1, subjectId: null })).status, 200);
    assert.equal((await school.admin.get(`/timetable/sections/${sectionB}`)).body.entries.length, 0);
  });

  it('period-wise attendance: the subject teacher takes the roll for their period only', async () => {
    assert.equal((await school.admin.patch('/school', { settings: { attendanceMode: 'PERIOD' } })).status, 200);
    const my = (await subj.get(`/attendance/my-classes?date=${today}`)).body;
    assert.equal(my.mode, 'PERIOD');
    const call = my.rollCalls.find((r: any) => r.periodId === p1);
    assert.ok(call, JSON.stringify(my));
    assert.equal(call.marked, false);
    const entries = cls.students.map((st, i) => ({ studentId: st.id, status: i === 0 ? 'ABSENT' : 'PRESENT' }));
    assert.equal((await other.put('/attendance/roll', { sectionId: cls.sectionId, date: today, periodId: p1, entries })).status, 403);
    const saved = await subj.put('/attendance/roll', { sectionId: cls.sectionId, date: today, periodId: p1, entries });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.absent, 1);
    assert.equal((await subj.put('/attendance/roll', { sectionId: cls.sectionId, date: today, periodId: brk, entries })).status, 400);
    assert.equal((await subj.get(`/attendance/my-classes?date=${today}`)).body.rollCalls.find((r: any) => r.periodId === p1).marked, true);
    const summary = (await cls.students[0].parent.get(`/attendance/students/${cls.students[0].id}`)).body;
    assert.equal(summary.subjectWise[0].subject.id, subjectId);
    assert.equal(summary.subjectWise[0].absent, 1);
    await school.admin.patch('/school', { settings: { attendanceMode: 'DAILY' } });
  });
});

describe('daily attendance, leave and reports', () => {
  it('approved leave shows on the roll; the class teacher\'s marks feed the student, section and school reports', async () => {
    const st = cls.students[1];
    const leave = await st.parent.post('/student-leave', { studentId: st.id, fromDate: today, toDate: today, reason: 'Family function' });
    assert.equal(leave.status, 201, JSON.stringify(leave.body));
    assert.equal((await subj.post(`/student-leave/${leave.body.id}/review`, { decision: 'APPROVED' })).status, 403, 'only the class teacher decides');
    assert.equal((await cls.teacher.post(`/student-leave/${leave.body.id}/review`, { decision: 'APPROVED', note: 'OK' })).status, 201);
    const roll = (await cls.teacher.get(`/attendance/roll?sectionId=${cls.sectionId}&date=${today}`)).body;
    assert.equal(roll.editable, true);
    assert.equal(roll.students.find((x: any) => x.id === st.id).leaveReason, 'Family function');

    const entries = [
      { studentId: cls.students[0].id, status: 'PRESENT' },
      { studentId: cls.students[1].id, status: 'EXCUSED' },
      { studentId: cls.students[2].id, status: 'LATE' },
    ];
    assert.equal((await subj.put('/attendance/roll', { sectionId: cls.sectionId, date: today, entries })).status, 403, 'a subject teacher cannot take the daily roll');
    const r = await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: today, entries });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.percent, 100, 'late counts as attended; excused is left out');

    // Correction is audited.
    entries[0].status = 'ABSENT';
    await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: today, entries });
    const audit = (await school.admin.get('/audit-logs?pageSize=20')).body.items;
    const corr = audit.find((x: any) => x.action === 'attendance.corrected');
    assert.deepEqual(corr.metadata.changed, [{ studentId: cls.students[0].id, from: 'PRESENT', to: 'ABSENT' }]);

    const report = (await cls.teacher.get(`/attendance/sections/${cls.sectionId}/report?month=${today.slice(0, 7)}`)).body;
    assert.equal(report.workingDaysMarked, 1);
    assert.equal(report.students.find((x: any) => x.student.id === cls.students[0].id).shortage, true);
    assert.equal((await other.get(`/attendance/sections/${cls.sectionId}/report`)).status, 404);
    assert.equal((await cls.students[0].parent.get(`/attendance/sections/${cls.sectionId}/report`)).status, 404);

    const overview = (await school.admin.get(`/attendance/overview?date=${today}`)).body;
    assert.equal(overview.sectionsMarked, 1);
    assert.equal(overview.overall.absent, 1);
    assert.equal((await cls.teacher.get('/attendance/overview')).status, 403);

    const me = (await cls.students[0].parent.get(`/attendance/students/${cls.students[0].id}`)).body;
    assert.equal(me.basis, 'DAILY');
    assert.equal(me.overall.percent, 0);
    assert.equal(me.shortage, true);
    assert.equal((await cls.students[0].parent.get(`/attendance/students/${cls.students[0].id}?from=${today}&to=${todayIst(-1)}`)).status, 400);
  });

  it('a parent can withdraw a pending application but not a decided one, and dates are checked', async () => {
    const st = cls.students[2];
    assert.equal((await st.parent.post('/student-leave', { studentId: st.id, fromDate: todayIst(3), toDate: todayIst(2), reason: 'Backwards' })).status, 400);
    assert.equal((await st.parent.post('/student-leave', { studentId: st.id, fromDate: todayIst(-20), toDate: todayIst(-19), reason: 'Too late' })).status, 400);
    assert.equal((await st.parent.post('/student-leave', { studentId: st.id, fromDate: todayIst(70), toDate: todayIst(71), reason: 'Too early' })).status, 400);
    const a = await st.parent.post('/student-leave', { studentId: st.id, fromDate: todayIst(5), toDate: todayIst(6), reason: 'Trip' });
    assert.equal(a.status, 201);
    assert.equal((await st.parent.post('/student-leave', { studentId: st.id, fromDate: todayIst(6), toDate: todayIst(7), reason: 'Overlap' })).status, 409);
    assert.equal((await cls.students[0].parent.post(`/student-leave/${a.body.id}/cancel`)).status, 404, 'only the applicant can withdraw');
    const c = await st.parent.post(`/student-leave/${a.body.id}/cancel`);
    assert.equal(c.status, 201);
    assert.equal(c.body.status, 'CANCELLED');
    assert.equal((await st.parent.post(`/student-leave/${a.body.id}/cancel`)).status, 409);
    assert.equal((await cls.teacher.post(`/student-leave/${a.body.id}/review`, { decision: 'APPROVED' })).status, 409);
  });
});

describe('homework, materials and files', () => {
  it('edits and deletes homework under the right rules', async () => {
    const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
    assert.equal((await subj.post('/homework', { sectionId: cls.sectionId, subjectId, title: 'Past due', instructions: 'x', dueAt: new Date(Date.now() - 3_600_000).toISOString() })).status, 400);
    const hw = await subj.post('/homework', { sectionId: cls.sectionId, subjectId, title: 'Fractions', instructions: 'Ex 3.1', dueAt: due, maxMarks: 10, allowLate: false });
    assert.equal(hw.status, 201, JSON.stringify(hw.body));
    assert.equal((await other.patch(`/homework/${hw.body.id}`, { title: 'Hijack' })).status, 404, 'invisible to a teacher with no link to the class');
    const kidEmail = `kid.${stamp}@${school.code.toLowerCase()}.test`;
    const acct = await school.admin.post(`/students/${cls.students[0].id}/account`, { email: kidEmail });
    const kid = await loginAs(s.base, school.code, kidEmail, acct.body.temporaryPassword);
    const sub = await kid.put(`/homework/${hw.body.id}/submission`, { text: 'My answers' });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    assert.equal((await kid.put(`/homework/${hw.body.id}/submission`, {})).status, 400, 'empty submissions are refused');
    assert.equal((await subj.patch(`/submissions/${sub.body.id}`, {})).status, 404);
    assert.equal((await subj.patch(`/homework/submissions/${sub.body.id}`, { status: 'GRADED', marks: 11 })).status, 400);
    assert.equal((await subj.patch(`/homework/submissions/${sub.body.id}`, { status: 'GRADED' })).status, 400, 'marked homework needs marks');
    assert.equal((await subj.patch(`/homework/submissions/${sub.body.id}`, { status: 'GRADED', marks: 8, feedback: 'Good' })).status, 200);
    assert.equal((await subj.patch(`/homework/${hw.body.id}`, { maxMarks: 5 })).status, 400, 'cannot drop the maximum below given marks');
    assert.equal((await subj.patch(`/homework/${hw.body.id}`, { title: 'Fractions (revised)' })).body.title, 'Fractions (revised)');
    assert.equal((await kid.put(`/homework/${hw.body.id}/submission`, { text: 'Changed' })).status, 400, 'graded work is locked');
    assert.equal((await subj.req('DELETE', `/api/v1/homework/${hw.body.id}`)).status, 400, 'a teacher cannot delete homework that has submissions');
    assert.equal((await school.admin.req('DELETE', `/api/v1/homework/${hw.body.id}`)).status, 204, 'the office can');
    assert.equal((await kid.get(`/homework/${hw.body.id}`)).status, 404);
  });

  it('a file can be attached only by its uploader, once, and deleted by its uploader', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%test\n');
    const mine = await subj.upload('/files', 'notes.pdf', pdf, 'application/pdf');
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    const theirs = await cls.teacher.upload('/files', 'theirs.pdf', pdf, 'application/pdf');
    const steal = await subj.post('/materials', { subjectId, sectionIds: [cls.sectionId], chapter: 'Ch 1', title: 'Stolen', fileIds: [theirs.body.id] });
    assert.equal(steal.status, 400);
    const m = await subj.post('/materials', { subjectId, sectionIds: [cls.sectionId], chapter: 'Ch 1', title: 'Fractions notes', fileIds: [mine.body.id] });
    assert.equal(m.status, 201, JSON.stringify(m.body));
    const again = await subj.post('/materials', { subjectId, sectionIds: [cls.sectionId], chapter: 'Ch 1', title: 'Twice', fileIds: [mine.body.id] });
    assert.equal(again.status, 400, 'a file cannot be attached twice');
    assert.equal((await subj.post('/materials', { subjectId, sectionIds: [sectionB], chapter: 'Ch 1', title: 'Not my class', description: 'x' })).status, 403);
    assert.equal((await subj.post('/materials', { subjectId, sectionIds: [cls.sectionId], chapter: 'Ch 1', title: 'Nothing attached' })).status, 400);
    assert.equal((await cls.teacher.req('DELETE', `/api/v1/files/${mine.body.id}`)).status, 404, 'only the uploader can delete a file');
    assert.equal((await cls.teacher.req('DELETE', `/api/v1/files/${theirs.body.id}`)).status, 204);
    const parentView = (await cls.students[0].parent.get(`/materials?studentId=${cls.students[0].id}`)).body;
    assert.deepEqual(parentView.map((x: any) => x.title), ['Fractions notes']);
    const url = await cls.students[0].parent.get(`/files/${mine.body.id}/url`);
    assert.equal(url.status, 200);
    assert.equal((await other.get(`/files/${mine.body.id}/url`)).status, 404);

    assert.equal((await cls.teacher.patch(`/materials/${m.body.id}`, { title: 'Mine now' })).status, 403, 'the class teacher sees it but did not share it');
    assert.equal((await subj.patch(`/materials/${m.body.id}`, { title: 'Fractions notes v2', linkUrl: 'http://insecure.example' })).status, 400);
    assert.equal((await subj.patch(`/materials/${m.body.id}`, { title: 'Fractions notes v2' })).body.title, 'Fractions notes v2');
    assert.equal((await subj.req('DELETE', `/api/v1/materials/${m.body.id}`)).status, 204);
    assert.equal((await cls.students[0].parent.get(`/files/${mine.body.id}/url`)).status, 404, 'the file went with the material');
  });
});

describe('examinations, report cards and class results', () => {
  let pt: string;
  let hy: string;
  let ptPaper: string;
  let hyPaper: string;

  it('validates exam dates and papers', async () => {
    const cats = (await school.admin.get('/grading/exam-categories')).body.items;
    const ptCat = cats.find((c: any) => c.code === 'PT');
    const hyCat = cats.find((c: any) => c.code === 'HY');
    assert.equal((await school.admin.post('/exams', { name: 'Out of year', examCategoryId: ptCat.id, startDate: todayIst(400), endDate: todayIst(401) })).status, 400);
    assert.equal((await cls.teacher.post('/exams', { name: 'Teacher exam', examCategoryId: ptCat.id, startDate: today, endDate: today })).status, 403);
    pt = (await school.admin.post('/exams', { name: 'Periodic Test 1', examCategoryId: ptCat.id, startDate: todayIst(-10), endDate: todayIst(-8) })).body.id;
    hy = (await school.admin.post('/exams', { name: 'Half-Yearly', examCategoryId: hyCat.id, startDate: todayIst(-3), endDate: today })).body.id;
    const outside = await school.admin.put(`/exams/${pt}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: today, startTime: '09:00', durationMins: 60, maxMarks: 40 }] });
    assert.equal(outside.status, 400);
    const sci = await school.admin.post('/academics/subjects', { code: 'SCI', name: 'Science' });
    const notTaught = await school.admin.put(`/exams/${pt}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId: sci.body.id, date: todayIst(-9), startTime: '09:00', durationMins: 60, maxMarks: 40 }] });
    assert.equal(notTaught.status, 400);
    assert.equal((await school.admin.put(`/exams/${pt}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(-9), startTime: '09:00', durationMins: 60, maxMarks: 40, passingMarks: 41 }] })).status, 400);
    ptPaper = (await school.admin.put(`/exams/${pt}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(-9), startTime: '09:00', durationMins: 60, maxMarks: 40 }] })).body[0].id;
    hyPaper = (await school.admin.put(`/exams/${hy}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(-2), startTime: '09:00', durationMins: 180, maxMarks: 80 }] })).body[0].id;
    assert.equal((await school.admin.patch(`/exams/${pt}`, { endDate: todayIst(-10) })).status, 400, 'a paper would fall outside the new dates');
  });

  it('keeps the schedule hidden until published', async () => {
    const parent = cls.students[0].parent;
    assert.deepEqual((await parent.get(`/exams?studentId=${cls.students[0].id}`)).body, []);
    await school.admin.patch(`/exams/${pt}`, { schedulePublished: true });
    assert.deepEqual((await parent.get(`/exams?studentId=${cls.students[0].id}`)).body.map((e: any) => e.id), [pt]);
    assert.equal((await parent.get(`/exams/${hy}`)).status, 404);
  });

  it('marks entry is limited to the subject teacher and the maximum; progress tracks completeness', async () => {
    const entries = (pcts: (number | null)[], max: number) => cls.students.map((st, i) => (pcts[i] === null ? { studentId: st.id, isAbsent: true } : { studentId: st.id, marks: (pcts[i]! / 100) * max }));
    assert.equal((await other.put(`/exams/${pt}/papers/${ptPaper}/marks`, { sectionId: cls.sectionId, entries: entries([50, 50, 50], 40) })).status, 403);
    assert.equal((await subj.put(`/exams/${pt}/papers/${ptPaper}/marks`, { sectionId: cls.sectionId, entries: entries([50, 50, 110], 40) })).status, 400);
    assert.equal((await subj.put(`/exams/${pt}/papers/${ptPaper}/marks`, { sectionId: sectionB, entries: entries([50, 50, 50], 40) })).status, 403);
    // Student 1: 50% then 90%. Student 2: 80% then 60% (a 20-point drop). Student 3: 75%, then absent.
    assert.equal((await subj.put(`/exams/${pt}/papers/${ptPaper}/marks`, { sectionId: cls.sectionId, entries: entries([50, 80, 75], 40) })).status, 200);
    let progress = (await school.admin.get(`/exams/${hy}/progress`)).body;
    assert.deepEqual([progress.complete, progress.total], [1, 2], 'section B has no students, so only its empty sheet counts as complete');
    assert.equal((await cls.teacher.get(`/exams/${hy}/progress`)).status, 403);
    assert.equal((await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: entries([90, 60], 80).slice(0, 2) })).status, 200);
    progress = (await school.admin.get(`/exams/${hy}/progress`)).body;
    const rowA = progress.rows.find((r: any) => r.sectionId === cls.sectionId);
    assert.deepEqual([rowA.entered, rowA.strength, rowA.complete], [2, 3, false]);
    assert.equal((await school.admin.post(`/exams/${hy}/publish`, {})).status, 409, 'publishing needs complete mark sheets');
    assert.equal((await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: entries([90, 60, null], 80) })).status, 200);
  });

  it('publishing locks marks and shows results; unpublishing unlocks them', async () => {
    const parent = cls.students[0].parent;
    assert.equal((await parent.get(`/results/students/${cls.students[0].id}`)).body.exams.length, 0, 'nothing before publishing');
    // Section B has no students, so its sheets are trivially complete; section A's are complete now.
    assert.equal((await school.admin.post(`/exams/${pt}/publish`, {})).status, 201);
    assert.equal((await school.admin.post(`/exams/${hy}/publish`, {})).status, 201);
    assert.equal((await school.admin.post(`/exams/${hy}/publish`, {})).status, 409);
    assert.equal((await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: [{ studentId: cls.students[0].id, marks: 80 }] })).status, 409);
    assert.equal((await school.admin.put(`/exams/${hy}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(-2), startTime: '10:00', durationMins: 180, maxMarks: 80 }] })).status, 409);
    assert.equal((await school.admin.req('DELETE', `/api/v1/exams/${hy}/papers/${hyPaper}`)).status, 409);

    const r = (await parent.get(`/results/students/${cls.students[0].id}`)).body;
    assert.equal(r.exams.length, 2);
    const hyRes = r.exams.find((e: any) => e.exam.id === hy);
    assert.equal(hyRes.subjects[0].percent, 90);
    assert.equal(hyRes.subjects[0].grade.label, 'A2');
    assert.equal(hyRes.subjects[0].classAveragePercent, 75, 'average of 90% and 60%; the absent student is left out');
    // Weighted: (50% x PT 10 + 90% x HY 30) / 40 = 80%.
    const maths = r.reportCard.subjects.find((x: any) => x.subject.id === subjectId);
    assert.equal(maths.percent, 80);
    assert.equal(maths.grade.label, 'B1');
    assert.equal(r.reportCard.overallPercent, 80);

    assert.equal((await school.admin.post(`/exams/${hy}/unpublish`)).status, 201);
    assert.equal((await parent.get(`/results/students/${cls.students[0].id}`)).body.exams.length, 1);
    assert.equal((await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: [{ studentId: cls.students[0].id, marks: 72 }] })).status, 200, 'same value');
    assert.equal((await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: [{ studentId: cls.students[0].id, marks: 70 }] })).status, 200);
    const audit = (await school.admin.get('/audit-logs?pageSize=30')).body.items;
    const corr = audit.find((x: any) => x.action === 'exam.marks_entered' && x.metadata.corrected?.length);
    assert.deepEqual(corr.metadata.corrected, [{ studentId: cls.students[0].id, from: '72', to: 70 }]);
    await subj.put(`/exams/${hy}/papers/${hyPaper}/marks`, { sectionId: cls.sectionId, entries: [{ studentId: cls.students[0].id, marks: 72 }] });
    await school.admin.post(`/exams/${hy}/publish`, {});
  });

  it('class results flag students whose results dropped 10 points or more', async () => {
    const r = (await subj.get(`/results/sections/${cls.sectionId}/exams/${hy}`)).body;
    assert.equal(r.previousExam.id, pt);
    const two = r.students.find((x: any) => x.student.id === cls.students[1].id);
    assert.deepEqual([two.previousPercent, two.percent, two.change, two.declining], [80, 60, -20, true]);
    const one = r.students.find((x: any) => x.student.id === cls.students[0].id);
    assert.equal(one.declining, false);
    const three = r.students.find((x: any) => x.student.id === cls.students[2].id);
    assert.equal(three.subjects[subjectId], 'AB');
    assert.equal(r.subjects[0].passRate, 100);
    assert.equal((await other.get(`/results/sections/${cls.sectionId}/exams/${hy}`)).status, 404);
    assert.equal((await cls.students[0].parent.get(`/results/sections/${cls.sectionId}/exams/${hy}`)).status, 404);
  });

  it('a paper without marks can be removed; one with marks cannot', async () => {
    const cats = (await school.admin.get('/grading/exam-categories')).body.items;
    const ae = (await school.admin.post('/exams', { name: 'Annual', examCategoryId: cats.find((c: any) => c.code === 'AE').id, startDate: todayIst(30), endDate: todayIst(35) })).body.id;
    const paper = (await school.admin.put(`/exams/${ae}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(31), startTime: '09:00', durationMins: 180, maxMarks: 80 }] })).body[0].id;
    assert.equal((await school.admin.req('DELETE', `/api/v1/exams/${ae}/papers/${paper}`)).status, 204);
    assert.equal((await school.admin.req('DELETE', `/api/v1/exams/${pt}/papers/${ptPaper}`)).status, 409);
  });
});

describe('notices and dashboards', () => {
  it('section-targeted notices reach only that section\'s families; teachers delete only their own', async () => {
    const forA = await cls.teacher.post('/announcements', { title: 'Class A picnic', body: 'Friday', audience: 'GUARDIANS', sectionIds: [cls.sectionId], eventDate: todayIst(4) });
    assert.equal(forA.status, 201, JSON.stringify(forA.body));
    assert.equal((await cls.teacher.post('/announcements', { title: 'Everyone', body: 'x', audience: 'EVERYONE' })).status, 403);
    assert.equal((await cls.teacher.post('/announcements', { title: 'Pinned', body: 'x', audience: 'GUARDIANS', sectionIds: [cls.sectionId], isPinned: true })).status, 403);
    assert.equal((await school.admin.post('/announcements', { title: 'Staff only', body: 'x', audience: 'STAFF', sectionIds: [cls.sectionId] })).status, 400);
    const office = await school.admin.post('/announcements', { title: 'Section B only', body: 'x', audience: 'STUDENTS_AND_GUARDIANS', sectionIds: [sectionB] });
    assert.equal(office.status, 201);
    const seen = (await cls.students[0].parent.get('/announcements')).body.map((x: any) => x.title);
    assert.ok(seen.includes('Class A picnic'));
    assert.ok(!seen.includes('Section B only'));
    const events = (await cls.students[0].parent.get('/announcements?events=true')).body.map((x: any) => x.title);
    assert.deepEqual(events, ['Class A picnic']);
    assert.equal((await cls.teacher.req('DELETE', `/api/v1/announcements/${office.body.id}`)).status, 403);
    assert.equal((await cls.teacher.req('DELETE', `/api/v1/announcements/${forA.body.id}`)).status, 204);
    assert.ok(!(await cls.students[0].parent.get('/announcements')).body.some((x: any) => x.title === 'Class A picnic'));
  });

  it('the teacher dashboard reflects real assignments and today\'s roll', async () => {
    const d = (await cls.teacher.get('/portal/teacher/dashboard')).body;
    const a = d.classes.find((c: any) => c.sectionId === cls.sectionId);
    assert.equal(a.isClassTeacher, true);
    assert.equal(a.strength, 3);
    assert.equal(d.attendanceToday[0].marked, true);
    const sd = (await subj.get('/portal/teacher/dashboard')).body;
    assert.deepEqual(sd.classes.map((c: any) => c.subjects.map((x: any) => x.id)), [[subjectId]]);
    assert.equal((await cls.students[0].parent.get('/portal/teacher/dashboard')).status, 403);
  });

  it('the student dashboard opens for the family and the management summary for the office', async () => {
    const d = await cls.students[0].parent.get(`/portal/students/${cls.students[0].id}/dashboard`);
    assert.equal(d.status, 200);
    assert.equal((await cls.students[0].parent.get(`/portal/students/${cls.students[1].id}/dashboard`)).status, 404);
    const m = (await school.admin.get('/portal/management/summary')).body;
    assert.equal(m.attendanceToday.sectionsMarked, 1);
    assert.equal(m.attendanceToday.sections, 2);
    assert.equal((await cls.teacher.get('/portal/management/summary')).status, 403);
  });
});
