import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { Client, loginAs, PASSWORD, startServer, type TestServer } from './helpers.js';

/**
 * Phase 2 (portals). Requires the seeded demo data. Covers record-level access
 * for every portal module: a teacher acts only on classes and subjects they
 * actually teach, a student only on their own work, a parent only on their own
 * children, and nothing crosses schools.
 */
type Tx = import('../src/prisma/tenant-db.service.js').Tx;

let s: TestServer;
let gAdmin: Client;
let mAdmin: Client;
let teacher: Client;
let parent: Client;
let demoStudent: Client;
let runFor: <T>(code: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
let ids: { greenwood: string; stmarys: string };

// The teacher's first teaching assignment, two classmates there (A, B), and a student elsewhere (C).
let teach: { sectionId: string; subjectId: string; label: string };
let otherSubjectInSection: string;
let foreignSectionId: string; // a section the teacher neither teaches nor leads
let classLed: string; // a section where the teacher is class teacher
let studentA: { id: string; client: Client };
let studentB: { id: string; client: Client };
let me: { studentId: string };
let children: string[];

async function studentLogin(studentId: string): Promise<Client> {
  const { hashPassword } = await import('../src/modules/auth/crypto.js');
  const hash = await hashPassword(PASSWORD);
  const email = `portal-test-${studentId.slice(0, 8)}@greenwood.demo`;
  await runFor('GREENWOOD', async (tx) => {
    const st = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    if (st.userId) {
      await tx.user.update({ where: { id: st.userId }, data: { passwordHash: hash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null } });
      return;
    }
    const role = await tx.role.findFirstOrThrow({ where: { key: 'STUDENT' } });
    const user = await tx.user.create({ data: { schoolId: st.schoolId, email, fullName: st.firstName, userType: 'STUDENT', passwordHash: hash } });
    await tx.userRole.create({ data: { schoolId: st.schoolId, userId: user.id, roleId: role.id } });
    await tx.student.update({ where: { id: studentId }, data: { userId: user.id } });
  });
  const email2 = await runFor('GREENWOOD', async (tx) => (await tx.user.findFirstOrThrow({ where: { student: { id: studentId } } })).email);
  return loginAs(s.base, 'GREENWOOD', email2);
}

before(async () => {
  s = await startServer();
  const { PrismaService } = await import('../src/prisma/prisma.service.js');
  const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
  const prisma = s.app.get(PrismaService);
  const db = s.app.get(TenantDb);
  const g = await prisma.school.findUniqueOrThrow({ where: { code: 'GREENWOOD' } });
  const m = await prisma.school.findUniqueOrThrow({ where: { code: 'STMARYS' } });
  ids = { greenwood: g.id, stmarys: m.id };
  runFor = (code, fn) => db.runFor(code === 'GREENWOOD' ? g.id : m.id, fn);

  gAdmin = await loginAs(s.base, 'GREENWOOD', 'admin@greenwood.demo');
  mAdmin = await loginAs(s.base, 'STMARYS', 'admin@stmarys.demo');
  teacher = await loginAs(s.base, 'GREENWOOD', 'teacher@greenwood.demo');
  parent = await loginAs(s.base, 'GREENWOOD', 'parent@greenwood.demo');
  demoStudent = await loginAs(s.base, 'GREENWOOD', 'student@greenwood.demo');
  me = (await demoStudent.get('/auth/me')).body;
  children = (await parent.get('/portal/children')).body.map((c: any) => c.id);

  const tme = (await teacher.get('/auth/me')).body;
  const mine = new Set<string>([...tme.teaching.subjects.map((x: any) => x.sectionId), ...tme.teaching.classTeacherOf.map((x: any) => x.sectionId)]);
  classLed = tme.teaching.classTeacherOf[0].sectionId;
  // Pick an assignment in a section the teacher does not lead, so class-teacher rights don't blur the test.
  const pick = tme.teaching.subjects.find((x: any) => !tme.teaching.classTeacherOf.some((c: any) => c.sectionId === x.sectionId)) ?? tme.teaching.subjects[0];
  teach = { sectionId: pick.sectionId, subjectId: pick.subjectId, label: pick.label };
  const sections = (await gAdmin.get('/academics/sections')).body;
  foreignSectionId = sections.find((x: any) => !mine.has(x.id)).id;

  const otherTa = await runFor('GREENWOOD', (tx) => tx.teachingAssignment.findFirstOrThrow({ where: { sectionId: teach.sectionId, staffId: { not: tme.staffId }, subject: { type: { not: 'CO_SCHOLASTIC' } } } }));
  otherSubjectInSection = otherTa.subjectId;

  const roster = (await gAdmin.get(`/students?sectionId=${teach.sectionId}&pageSize=100`)).body.items.filter((x: any) => x.id !== me.studentId && !children.includes(x.id));
  studentA = { id: roster[0].id, client: await studentLogin(roster[0].id) };
  studentB = { id: roster[1].id, client: await studentLogin(roster[1].id) };
});
after(async () => { await s.app.close(); });

describe('database isolation for portal tables', () => {
  it('every table with a school_id column has forced row-level security', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    const rows = await prisma.$queryRaw<{ table: string; rls: boolean; forced: boolean }[]>`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'school_id' AND NOT a.attisdropped)`;
    assert.ok(rows.length >= 35, `found ${rows.length} tenant tables`);
    // Two lookup tables are read by SECURITY DEFINER functions before the tenant is known, so they are
    // RLS-enabled but not forced: sessions (by token) and fee_gateway_orders (Razorpay webhooks).
    const unforced = new Set(['sessions', 'fee_gateway_orders']);
    const missing = rows.filter((r) => !r.rls || (!r.forced && !unforced.has(r.table))).map((r) => r.table);
    assert.deepEqual(missing, []);
    // The runtime role cannot touch the webhook lookup at all; only its trigger and resolver can.
    const [priv] = await prisma.$queryRaw<{ any: boolean }[]>`
      SELECT has_table_privilege('erp_app', 'fee_gateway_orders', 'SELECT,INSERT,UPDATE,DELETE') AS any`;
    assert.equal(priv.any, false);
  });

  it('portal tables return nothing without a tenant, and nothing from another school', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    for (const n of [await prisma.homework.count(), await prisma.attendanceRecord.count(), await prisma.examMark.count(), await prisma.storedFile.count(), await prisma.announcement.count(), await prisma.timetableEntry.count()]) {
      assert.equal(n, 0);
    }
    const foreign = await runFor('GREENWOOD', async (tx) => tx.homework.count({ where: { schoolId: ids.stmarys } }));
    assert.equal(foreign, 0);
    await assert.rejects(runFor('GREENWOOD', (tx) => tx.announcement.create({ data: { schoolId: ids.stmarys, title: 'x', body: 'x', audience: 'EVERYONE', createdById: '00000000-0000-0000-0000-000000000000' } })));
  });

  it('the migration that upgrades existing schools grants the same phase 2 permissions as new schools get', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261208030000_portals/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    const phase2 = ['timetable:', 'materials:', 'homework:submit', 'announcements:', 'student_leave:', 'remarks:'];
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => phase2.some((p) => g.permission.startsWith(p))).map((g) => `${r.key} ${g.permission} ${g.scope}`)));
    // PRINCIPAL already had announcements:manage before phase 2.
    fromCode.delete('PRINCIPAL announcements:manage ALL');
    fromCode.delete('SCHOOL_ADMIN announcements:manage ALL');
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
  });
});

describe('attendance', () => {
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const daysAgo = (n: number) => {
    const d = new Date(`${today()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  const rollFor = async (c: Client, sectionId: string, date: string) => (await c.get(`/attendance/roll?sectionId=${sectionId}&date=${date}`)).body;
  const allPresent = (roll: any) => roll.students.map((x: any) => ({ studentId: x.id, status: 'PRESENT' }));

  it('a class teacher marks their own class, and only theirs', async () => {
    const mine = (await teacher.get('/attendance/my-classes')).body;
    assert.ok(mine.rollCalls.some((r: any) => r.sectionId === classLed));
    const roll = await rollFor(teacher, classLed, today());
    assert.equal(roll.editable, true);
    const ok = await teacher.put('/attendance/roll', { sectionId: classLed, date: today(), entries: allPresent(roll) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.percent, 100);

    // A section they only teach a subject in: no daily roll call.
    const notLed = await rollFor(gAdmin, teach.sectionId, today());
    assert.equal((await teacher.put('/attendance/roll', { sectionId: teach.sectionId, date: today(), entries: allPresent(notLed) })).status, 403);
    // A section they have nothing to do with: cannot even read it.
    assert.equal((await teacher.get(`/attendance/roll?sectionId=${foreignSectionId}&date=${today()}`)).status, 404);
  });

  it('teachers are held to the edit window; the school office is not; nobody marks the future', async () => {
    const old = daysAgo(10);
    const roll = await rollFor(gAdmin, classLed, old);
    assert.equal((await teacher.put('/attendance/roll', { sectionId: classLed, date: old, entries: allPresent(roll) })).status, 403);
    assert.equal((await gAdmin.put('/attendance/roll', { sectionId: classLed, date: old, entries: allPresent(roll) })).status, 200);
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await gAdmin.put('/attendance/roll', { sectionId: classLed, date: future, entries: allPresent(roll) })).status, 400);
  });

  it('the roll must be exactly the section\'s students', async () => {
    const roll = await rollFor(teacher, classLed, today());
    const entries = allPresent(roll);
    assert.equal((await teacher.put('/attendance/roll', { sectionId: classLed, date: today(), entries: entries.slice(1) })).status, 400);
    assert.equal((await teacher.put('/attendance/roll', { sectionId: classLed, date: today(), entries: [...entries.slice(1), { studentId: studentA.id, status: 'ABSENT' }] })).status, 400);
  });

  it('students and parents read only their own attendance, and cannot mark it', async () => {
    assert.equal((await demoStudent.get(`/attendance/students/${me.studentId}`)).status, 200);
    assert.equal((await demoStudent.get(`/attendance/students/${studentA.id}`)).status, 404);
    for (const c of children) assert.equal((await parent.get(`/attendance/students/${c}`)).status, 200);
    assert.equal((await parent.get(`/attendance/students/${studentA.id}`)).status, 404);
    const roll = await rollFor(gAdmin, classLed, today());
    assert.equal((await demoStudent.put('/attendance/roll', { sectionId: classLed, date: today(), entries: allPresent(roll) })).status, 403);
    assert.equal((await demoStudent.get(`/attendance/roll?sectionId=${classLed}&date=${today()}`)).status, 404);
  });

  it('another school\'s section is invisible', async () => {
    const mSection = (await mAdmin.get('/academics/sections')).body[0];
    assert.equal((await gAdmin.get(`/attendance/roll?sectionId=${mSection.id}&date=${today()}`)).status, 404);
    assert.equal((await gAdmin.put('/attendance/roll', { sectionId: mSection.id, date: today(), entries: [{ studentId: studentA.id, status: 'PRESENT' }] })).status, 404);
  });
});

describe('homework and submissions', () => {
  let hwId: string;
  const due = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

  it('a teacher sets homework only for a subject they teach in that section', async () => {
    const ok = await teacher.post('/homework', { sectionId: teach.sectionId, subjectId: teach.subjectId, title: 'Portal test homework', instructions: 'Answer all questions.', dueAt: due(), maxMarks: 10 });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    hwId = ok.body.id;
    assert.equal((await teacher.post('/homework', { sectionId: teach.sectionId, subjectId: otherSubjectInSection, title: 'Not mine', instructions: 'x', dueAt: due() })).status, 403);
    assert.equal((await teacher.post('/homework', { sectionId: foreignSectionId, subjectId: teach.subjectId, title: 'Not mine', instructions: 'x', dueAt: due() })).status, 403);
    assert.equal((await demoStudent.post('/homework', { sectionId: teach.sectionId, subjectId: teach.subjectId, title: 'Student', instructions: 'x', dueAt: due() })).status, 403);
  });

  it('only students of that section see it', async () => {
    assert.equal((await studentA.client.get(`/homework/${hwId}`)).status, 200);
    const list = (await studentA.client.get('/homework?when=upcoming&pageSize=100')).body;
    assert.ok(list.items.some((h: any) => h.id === hwId));
    assert.equal((await demoStudent.get(`/homework/${hwId}`)).status, 404);
    assert.ok(!(await demoStudent.get('/homework?pageSize=100')).body.items.some((h: any) => h.id === hwId));
  });

  it('a student submits with a file; classmates cannot see it; the teacher grades it', async () => {
    const up = await studentA.client.upload('/files', 'answers.txt', 'My answers: 1) 42');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    // B cannot attach A's file.
    assert.equal((await studentB.client.put(`/homework/${hwId}/submission`, { fileIds: [up.body.id] })).status, 400);
    const sub = await studentA.client.put(`/homework/${hwId}/submission`, { text: 'Done', fileIds: [up.body.id] });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    assert.equal(sub.body.status, 'SUBMITTED');
    assert.equal((await studentB.client.put(`/homework/${hwId}/submission`, { text: 'Mine' })).status, 200);

    const asB = (await studentB.client.get(`/homework/${hwId}`)).body;
    assert.equal(asB.students.length, 1, 'a student sees only their own row');
    assert.equal(asB.students[0].id, studentB.id);
    // B cannot fetch A's file; A and the teacher can.
    assert.equal((await studentB.client.get(`/files/${up.body.id}/url`)).status, 404);
    assert.equal((await studentA.client.get(`/files/${up.body.id}/url`)).status, 200);
    assert.equal((await teacher.get(`/files/${up.body.id}/url`)).status, 200);
    assert.equal((await mAdmin.get(`/files/${up.body.id}/url`)).status, 404);

    const asTeacher = (await teacher.get(`/homework/${hwId}`)).body;
    assert.ok(asTeacher.canGrade);
    assert.ok(asTeacher.students.length > 2);
    const subId = asTeacher.students.find((x: any) => x.id === studentA.id).submission.id;
    assert.equal((await studentA.client.patch(`/homework/submissions/${subId}`, { status: 'GRADED', marks: 10 })).status, 403);
    assert.equal((await teacher.patch(`/homework/submissions/${subId}`, { status: 'GRADED', marks: 11 })).status, 400);
    const graded = await teacher.patch(`/homework/submissions/${subId}`, { status: 'GRADED', marks: 9, feedback: 'Good' });
    assert.equal(graded.status, 200);
    assert.equal(Number(graded.body.marks), 9);
    // Graded work is final for the student.
    assert.equal((await studentA.client.put(`/homework/${hwId}/submission`, { text: 'Changed' })).status, 400);
    // A teacher who does not teach the class cannot grade.
    const hod = await loginAs(s.base, 'GREENWOOD', 'hod@greenwood.demo');
    const hodMe = (await hod.get('/auth/me')).body;
    if (!hodMe.teaching.subjects.some((x: any) => x.sectionId === teach.sectionId && x.subjectId === teach.subjectId)) {
      const r = await hod.patch(`/homework/submissions/${subId}`, { status: 'RETURNED' });
      assert.ok(r.status === 403 || r.status === 404, `HOD got ${r.status}`);
    }
  });

  it('only the teacher who set homework can change it', async () => {
    const other = await runFor('GREENWOOD', (tx) => tx.teachingAssignment.findFirstOrThrow({ where: { sectionId: teach.sectionId, subjectId: otherSubjectInSection }, include: { staff: { include: { user: true } } } }));
    const { hashPassword } = await import('../src/modules/auth/crypto.js');
    const hash = await hashPassword(PASSWORD);
    await runFor('GREENWOOD', (tx) => tx.user.update({ where: { id: other.staff.userId }, data: { passwordHash: hash, failedLoginCount: 0, lockedUntil: null } }));
    const colleague = await loginAs(s.base, 'GREENWOOD', other.staff.user.email);
    assert.equal((await colleague.patch(`/homework/${hwId}`, { title: 'Hijacked' })).status, 403);
    assert.equal((await teacher.patch(`/homework/${hwId}`, { title: 'Portal test homework (edited)' })).status, 200);
  });
});

describe('files', () => {
  it('refuses disallowed types and content that does not match the extension', async () => {
    assert.equal((await teacher.upload('/files', 'page.html', '<script>alert(1)</script>')).status, 400);
    assert.equal((await teacher.upload('/files', 'fake.pdf', 'not really a pdf')).status, 400);
    assert.equal((await teacher.upload('/files', 'run.exe', Buffer.from([0x4d, 0x5a, 0x90, 0]))).status, 400);
    assert.equal((await parent.upload('/files', 'note.txt', 'parents cannot upload')).status, 403);
  });

  it('download links are signed and cannot be altered', async () => {
    const mats = (await demoStudent.get('/materials')).body;
    const link = (await demoStudent.get(`/files/${mats[0].files[0].id}/url`)).body.url as string;
    const ok = await fetch(s.base + link);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
    const [payload, sig] = link.split('token=')[1].split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...claims, k: claims.k.replace(/^[^/]+/, ids.stmarys) })).toString('base64url');
    assert.equal((await fetch(`${s.base}/api/v1/files/download?token=${forged}.${sig}`)).status, 403);
    assert.equal((await fetch(`${s.base}/api/v1/files/download?token=${payload}.${sig.slice(0, -2)}xx`)).status, 403);
  });

  it('the S3 driver hands out pre-signed, short-lived, private links', async () => {
    const { StorageService } = await import('../src/modules/storage/storage.service.js');
    const svc = new StorageService();
    Object.assign(svc, { cfg: { driver: 's3', urlTtlSeconds: 300, s3: { bucket: 'erp-test', region: 'ap-south-1', forcePathStyle: true, endpoint: 'https://s3.example.test', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret' } } });
    const { url } = await svc.signedUrl(`${ids.greenwood}/2026/12/x.pdf`, 'Notes – ch 1.pdf', 'application/pdf', false);
    const u = new URL(url);
    assert.equal(u.host, 's3.example.test');
    assert.ok(u.pathname.startsWith(`/erp-test/${ids.greenwood}/`));
    assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
    assert.ok(u.searchParams.get('X-Amz-Signature'));
    assert.match(u.searchParams.get('response-content-disposition')!, /^attachment; filename\*=UTF-8''Notes%20%E2%80%93%20ch%201\.pdf$/);
  });

  it('study materials follow class membership', async () => {
    const mine = (await demoStudent.get('/materials')).body;
    assert.ok(mine.length > 0);
    const someoneElses = (await gAdmin.get('/materials')).body.find((m: any) => !mine.some((x: any) => x.id === m.id));
    assert.equal((await demoStudent.get(`/files/${someoneElses.files[0].id}/url`)).status, 404);
    // A teacher shares only with sections where they teach the subject.
    assert.equal((await teacher.post('/materials', { subjectId: teach.subjectId, sectionIds: [foreignSectionId], chapter: 'X', title: 'Not allowed', description: 'x' })).status, 403);
    const ok = await teacher.post('/materials', { subjectId: teach.subjectId, sectionIds: [teach.sectionId], chapter: 'Revision', title: 'Portal test notes', description: 'Revise chapters 1 to 3' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.ok((await studentA.client.get('/materials')).body.some((m: any) => m.id === ok.body.id));
    assert.ok(!(await demoStudent.get('/materials')).body.some((m: any) => m.id === ok.body.id));
    assert.equal((await teacher.req('DELETE', `/api/v1/materials/${ok.body.id}`)).status, 204);
  });
});

describe('examinations and results', () => {
  let ut2: any;
  let paper: any;

  before(async () => {
    const exams = (await gAdmin.get('/exams')).body;
    ut2 = exams.find((e: any) => e.name === 'Unit Test 2');
    if (ut2.resultsPublishedAt) await gAdmin.post(`/exams/${ut2.id}/unpublish`);
    const section = (await gAdmin.get('/academics/sections')).body.find((x: any) => x.id === teach.sectionId);
    paper = ut2.papers.find((p: any) => p.subject.id === teach.subjectId && p.grade.id === section.gradeId);
  });

  it('a subject teacher enters marks for their own subject and section only', async () => {
    const sheet = await teacher.get(`/exams/${ut2.id}/papers/${paper.id}/marks?sectionId=${teach.sectionId}`);
    assert.equal(sheet.status, 200, JSON.stringify(sheet.body));
    assert.ok(sheet.body.canEnter);
    const entries = sheet.body.students.map((x: any, i: number) => ({ studentId: x.id, marks: i % paper.maxMarks, isAbsent: false }));
    assert.equal((await teacher.put(`/exams/${ut2.id}/papers/${paper.id}/marks`, { sectionId: teach.sectionId, entries: [{ studentId: entries[0].studentId, marks: paper.maxMarks + 1 }] })).status, 400);
    assert.equal((await teacher.put(`/exams/${ut2.id}/papers/${paper.id}/marks`, { sectionId: teach.sectionId, entries })).status, 200);

    const otherPaper = ut2.papers.find((p: any) => p.subject.id === otherSubjectInSection && p.grade.id === paper.grade.id);
    assert.ok(otherPaper, 'another subject\'s paper exists for this class');
    assert.equal((await teacher.get(`/exams/${ut2.id}/papers/${otherPaper.id}/marks?sectionId=${teach.sectionId}`)).status, 403);
    assert.equal((await teacher.put(`/exams/${ut2.id}/papers/${otherPaper.id}/marks`, { sectionId: teach.sectionId, entries: [{ studentId: entries[0].studentId, marks: 1 }] })).status, 403);
    assert.equal((await studentA.client.put(`/exams/${ut2.id}/papers/${paper.id}/marks`, { sectionId: teach.sectionId, entries: [{ studentId: studentA.id, marks: paper.maxMarks }] })).status, 403);
  });

  it('students see results only once published, and publishing locks marks', async () => {
    const before = (await studentA.client.get(`/results/students/${studentA.id}`)).body;
    assert.ok(!before.exams.some((e: any) => e.exam.id === ut2.id), 'unpublished results are hidden');
    assert.ok(before.exams.length >= 1, 'published results are shown');
    assert.ok(before.reportCard.subjects.length > 0);

    assert.equal((await teacher.post(`/exams/${ut2.id}/publish`, { force: true })).status, 403);
    assert.equal((await gAdmin.post(`/exams/${ut2.id}/publish`, {})).status, 409, 'refuses while marks are missing');
    assert.equal((await gAdmin.post(`/exams/${ut2.id}/publish`, { force: true })).status, 201);
    try {
      const afterPublish = (await studentA.client.get(`/results/students/${studentA.id}`)).body;
      const r = afterPublish.exams.find((e: any) => e.exam.id === ut2.id);
      assert.ok(r, 'published exam appears');
      assert.ok(r.subjects.some((x: any) => x.subject.id === teach.subjectId && x.grade));
      const sheet = (await teacher.get(`/exams/${ut2.id}/papers/${paper.id}/marks?sectionId=${teach.sectionId}`)).body;
      assert.equal(sheet.locked, true);
      assert.equal((await teacher.put(`/exams/${ut2.id}/papers/${paper.id}/marks`, { sectionId: teach.sectionId, entries: [{ studentId: studentA.id, marks: 1 }] })).status, 409);
    } finally {
      await gAdmin.post(`/exams/${ut2.id}/unpublish`);
    }
  });

  it('results of other students are not visible to a student or another parent', async () => {
    assert.equal((await demoStudent.get(`/results/students/${studentA.id}`)).status, 404);
    assert.equal((await parent.get(`/results/students/${studentA.id}`)).status, 404);
    assert.equal((await studentA.client.get(`/results/sections/${teach.sectionId}/exams/${ut2.id}`)).status, 404);
    assert.equal((await teacher.get(`/results/sections/${teach.sectionId}/exams/${ut2.id}`)).status, 200);
    assert.equal((await teacher.get(`/results/sections/${foreignSectionId}/exams/${ut2.id}`)).status, 404);
  });

  it('a draft exam schedule stays hidden from students', async () => {
    const cats = (await gAdmin.get('/grading/exam-categories')).body.items;
    const name = `Draft test ${Date.now()}`;
    const exam = await gAdmin.post('/exams', { name, examCategoryId: cats[0].id, startDate: '2027-01-11', endDate: '2027-01-12' });
    assert.equal(exam.status, 201, JSON.stringify(exam.body));
    assert.equal((await demoStudent.get(`/exams/${exam.body.id}`)).status, 404);
    assert.ok(!(await demoStudent.get('/exams')).body.some((e: any) => e.id === exam.body.id));
    assert.equal((await teacher.post('/exams', { name: `${name} 2`, examCategoryId: cats[0].id, startDate: '2027-01-11', endDate: '2027-01-12' })).status, 403);
  });
});

describe('announcements', () => {
  it('teachers post only to students and parents of sections they teach', async () => {
    assert.equal((await teacher.post('/announcements', { title: 'Everyone!', body: 'x', audience: 'EVERYONE' })).status, 403);
    assert.equal((await teacher.post('/announcements', { title: 'Wrong class', body: 'x', audience: 'STUDENTS', sectionIds: [foreignSectionId] })).status, 403);
    const ok = await teacher.post('/announcements', { title: 'Portal test: quiz on Friday', body: 'Revise chapter 2', audience: 'STUDENTS', sectionIds: [teach.sectionId] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.ok((await studentA.client.get('/announcements?limit=100')).body.some((a: any) => a.id === ok.body.id));
    assert.ok(!(await demoStudent.get('/announcements?limit=100')).body.some((a: any) => a.id === ok.body.id));
    assert.ok(!(await parent.get('/announcements?limit=100')).body.some((a: any) => a.id === ok.body.id), 'STUDENTS audience is not shown to parents');
    assert.equal((await demoStudent.req('DELETE', `/api/v1/announcements/${ok.body.id}`)).status, 403);
    assert.equal((await teacher.req('DELETE', `/api/v1/announcements/${ok.body.id}`)).status, 204);
  });

  it('staff notices are not shown to students or parents', async () => {
    const staffOnly = (await gAdmin.get('/announcements?limit=100')).body.filter((a: any) => a.audience === 'STAFF');
    assert.ok(staffOnly.length > 0);
    const seen = [...(await demoStudent.get('/announcements?limit=100')).body, ...(await parent.get('/announcements?limit=100')).body];
    assert.ok(!seen.some((a: any) => a.audience === 'STAFF'));
    assert.ok((await teacher.get('/announcements?limit=100')).body.some((a: any) => a.audience === 'STAFF'));
  });
});

describe('student leave', () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  it('a parent applies for their own child only; the class teacher decides', async () => {
    const child = children[0];
    await runFor('GREENWOOD', (tx) => tx.studentLeaveRequest.deleteMany({ where: { studentId: child, reason: 'Portal test' } }));
    assert.equal((await parent.post('/student-leave', { studentId: studentA.id, fromDate: day(20), toDate: day(21), reason: 'Portal test' })).status, 404);
    const app = await parent.post('/student-leave', { studentId: child, fromDate: day(20), toDate: day(21), reason: 'Portal test' });
    assert.equal(app.status, 201, JSON.stringify(app.body));
    assert.equal((await parent.post('/student-leave', { studentId: child, fromDate: day(21), toDate: day(22), reason: 'Portal test' })).status, 409, 'overlap refused');
    assert.equal((await demoStudent.post(`/student-leave/${app.body.id}/review`, { decision: 'APPROVED' })).status, 403);

    // Find the child's class teacher and log in as them.
    const ct = await runFor('GREENWOOD', (tx) => tx.enrollment.findFirstOrThrow({ where: { studentId: child, status: 'ACTIVE' }, include: { section: { include: { classTeacher: { include: { user: true } } } } } }));
    const { hashPassword } = await import('../src/modules/auth/crypto.js');
    const hash = await hashPassword(PASSWORD);
    await runFor('GREENWOOD', (tx) => tx.user.update({ where: { id: ct.section.classTeacher!.userId }, data: { passwordHash: hash, failedLoginCount: 0, lockedUntil: null } }));
    const classTeacher = await loginAs(s.base, 'GREENWOOD', ct.section.classTeacher!.user.email);
    if (ct.section.classTeacher!.user.email !== 'teacher@greenwood.demo') {
      const r = await teacher.post(`/student-leave/${app.body.id}/review`, { decision: 'APPROVED' });
      assert.ok(r.status === 403 || r.status === 404, `non-class-teacher got ${r.status}`);
    }
    const listed = (await classTeacher.get('/student-leave?status=PENDING')).body.find((x: any) => x.id === app.body.id);
    assert.ok(listed?.canReview);
    assert.equal((await classTeacher.post(`/student-leave/${app.body.id}/review`, { decision: 'APPROVED', note: 'OK' })).status, 201);
    assert.equal((await classTeacher.post(`/student-leave/${app.body.id}/review`, { decision: 'REJECTED' })).status, 409);
    const mine = (await parent.get('/student-leave')).body.find((x: any) => x.id === app.body.id);
    assert.equal(mine.status, 'APPROVED');
  });
});

describe('timetable, remarks and dashboards', () => {
  it('a student reads their own class timetable only', async () => {
    const own = await demoStudent.get(`/timetable/students/${me.studentId}`);
    assert.equal(own.status, 200);
    assert.ok(own.body.entries.length > 20);
    assert.equal((await demoStudent.get(`/timetable/sections/${teach.sectionId}`)).status, own.body.section.id === teach.sectionId ? 200 : 404);
    assert.equal((await demoStudent.get(`/timetable/students/${studentA.id}`)).status, 404);
  });

  it('the timetable refuses to double-book a teacher', async () => {
    const tt = (await gAdmin.get(`/timetable/sections/${teach.sectionId}`)).body;
    const busy = tt.entries.find((e: any) => e.staff);
    const elsewhere = (await gAdmin.get('/academics/sections')).body.find((x: any) => x.id !== teach.sectionId && x.grade.id === tt.section.grade.id);
    assert.ok(elsewhere, 'another section of the same class exists');
    const r = await gAdmin.put(`/timetable/sections/${elsewhere.id}/slots`, { dayOfWeek: busy.dayOfWeek, periodId: busy.periodId, subjectId: busy.subject.id, staffId: busy.staff.id });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal((await teacher.put(`/timetable/sections/${teach.sectionId}/slots`, { dayOfWeek: 1, periodId: busy.periodId, subjectId: null })).status, 403);
  });

  it('private remarks stay with staff; shared remarks reach the family', async () => {
    const priv = await teacher.post(`/students/${studentA.id}/remarks`, { category: 'SUPPORT_NEEDED', text: 'Portal test private note' });
    const shared = await teacher.post(`/students/${studentA.id}/remarks`, { category: 'ACHIEVEMENT', text: 'Portal test shared note', sharedWithFamily: true });
    assert.equal(priv.status, 201);
    assert.equal(shared.status, 201);
    const seen = (await studentA.client.get(`/students/${studentA.id}/remarks`)).body.map((r: any) => r.id);
    assert.ok(seen.includes(shared.body.id) && !seen.includes(priv.body.id));
    assert.equal((await teacher.post(`/students/${me.studentId}/remarks`, { category: 'ACADEMIC', text: 'Not my student' })).status,
      (await teacher.get(`/students/${me.studentId}`)).status === 200 ? 201 : 404);
    assert.equal((await studentA.client.post(`/students/${studentA.id}/remarks`, { category: 'ACADEMIC', text: 'Self praise' })).status, 403);
  });

  it('dashboards open only for the user\'s own students', async () => {
    assert.equal((await demoStudent.get(`/portal/students/${me.studentId}/dashboard`)).status, 200);
    assert.equal((await demoStudent.get(`/portal/students/${studentA.id}/dashboard`)).status, 404);
    for (const c of children) assert.equal((await parent.get(`/portal/students/${c}/dashboard`)).status, 200);
    assert.equal((await parent.get(`/portal/students/${studentA.id}/dashboard`)).status, 404);
    assert.equal((await parent.get('/portal/children')).body.length, 2);
    assert.equal((await demoStudent.get('/portal/children')).status, 403);
    const t = (await teacher.get('/portal/teacher/dashboard')).body;
    assert.ok(t.classes.some((c: any) => c.sectionId === teach.sectionId));
    assert.equal((await demoStudent.get('/portal/teacher/dashboard')).status, 403);
    assert.equal((await demoStudent.get('/portal/management/summary')).status, 403);
  });
});
