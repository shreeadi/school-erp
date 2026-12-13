import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { buildClass, Client, loginAs, PASSWORD, provisionSchool, startServer, todayIst, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Phase 5: the AI layer. These tests run the real Python AI service (from
 * services/ai, with AI_TEST_PYTHON or python3) against the same database, with
 * a local stub in place of the Anthropic API. So a request goes browser → API
 * → AI service → pgvector (under RLS) → "model", end to end.
 */
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type Built = Awaited<ReturnType<typeof buildClass>>;

let s: TestServer;
let school: FreshSchool;
let cls: Built;
let cls6: Built;
let runFor: <T>(schoolId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
let ai: ChildProcess;
let llm: { server: Server; base: string; requests: any[]; reply: { text: string; stop_reason: string } };
let sciId: string;
const students: { id: string; client: Client; userId: string }[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address() as AddressInfo; srv.close(() => resolve(port)); });
  });
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Stands in for the Anthropic Messages API and records what it was sent. */
async function startLlmStub() {
  const requests: any[] = [];
  const reply = { text: 'Plants make food in their leaves [1].', stop_reason: 'end_turn' };
  const server = createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req));
    requests.push({ path: req.url, headers: req.headers, body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: body.model,
      content: reply.text ? [{ type: 'text', text: reply.text }] : [], stop_reason: reply.stop_reason, stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20 },
    }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, reply };
}

async function startAiService(llmBase: string) {
  const port = await freePort();
  const cwd = fileURLToPath(new URL('../../../../services/ai/', import.meta.url));
  const proc = spawn(process.env.AI_TEST_PYTHON ?? 'python3', ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)], {
    cwd, stdio: ['ignore', 'ignore', process.env.TEST_AI_LOGS === '1' ? 'inherit' : 'ignore'],
    env: { ...process.env, LLM_API_KEY: 'sk-test-key', LLM_API_URL: llmBase, EMBEDDING_PROVIDER: 'local' },
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    if (proc.exitCode !== null) throw new Error('The AI service exited; install services/ai/requirements.txt or set AI_TEST_PYTHON');
    if (await fetch(`${url}/health`).then((r) => r.ok).catch(() => false)) return { proc, url };
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The AI service did not start');
}

async function studentLogin(studentId: string) {
  const email = `pupil.${uniqueStamp().toLowerCase()}@${school.code.toLowerCase()}.test`;
  const acct = await school.admin.post(`/students/${studentId}/account`, { email });
  assert.equal(acct.status, 201, JSON.stringify(acct.body));
  const c = await loginAs(s.base, school.code, email, acct.body.temporaryPassword);
  await c.post('/auth/change-password', { currentPassword: acct.body.temporaryPassword, newPassword: PASSWORD });
  return { id: studentId, client: c, userId: acct.body.userId as string };
}

async function share(teacher: Client, sectionId: string, chapter: string, fileName: string, text: string) {
  const up = await teacher.upload('/files', fileName, text);
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const m = await teacher.post('/materials', { subjectId: sciId, sectionIds: [sectionId], chapter, title: `${chapter} notes`, fileIds: [up.body.id] });
  assert.equal(m.status, 201, JSON.stringify(m.body));
  return m.body.id as string;
}

before(async () => {
  llm = await startLlmStub();
  const svc = await startAiService(llm.base);
  ai = svc.proc;
  process.env.AI_SERVICE_URL = svc.url;
  s = await startServer();
  const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
  const db = s.app.get(TenantDb);
  runFor = (schoolId, fn) => db.runFor(schoolId, fn);

  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 3 });
  cls6 = await buildClass(s.base, school, { students: 1, gradeCode: '6' });
  const a = school.admin;
  sciId = (await a.post('/academics/subjects', { code: 'SCI', name: 'Science' })).body.id;
  for (const c of [cls, cls6]) {
    await a.put('/academics/curriculum', { academicYearId: c.academicYearId, gradeId: c.gradeId, subjects: [{ subjectId: sciId }] });
    assert.equal((await a.post(`/staff/${c.teacherStaffId}/assignments`, { sectionId: c.sectionId, subjectId: sciId })).status, 201);
  }
  for (const st of cls.students.slice(0, 2)) students.push(await studentLogin(st.id));
});
after(async () => {
  await s?.app.close();
  ai?.kill();
  llm?.server.close();
});

// ═══════════════════════════════ Database ═══════════════════════════════
describe('phase 5 database rules', () => {
  it('the AI tables return nothing without a tenant', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    for (const n of [await prisma.aiDocument.count(), await prisma.aiChunk.count(), await prisma.aiConversation.count(), await prisma.aiMessage.count()]) assert.equal(n, 0);
  });

  it('the migration that upgrades existing schools grants the same AI permissions as new schools get', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261215090000_ai/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => g.permission.startsWith('ai')).map((g) => `${r.key} ${g.permission} ${g.scope}`)));
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
  });

  it('seeded schools got the AI permissions through the migration', async () => {
    const perms = async (email: string) => {
      const me = (await (await loginAs(s.base, 'GREENWOOD', email)).get('/auth/me')).body;
      return Array.isArray(me.permissions) ? me.permissions.map((p: any) => (typeof p === 'string' ? p : p.permission)) : Object.keys(me.permissions);
    };
    const has = (list: string[], p: string) => list.some((x) => x.startsWith(p));
    const student = await perms('student@greenwood.demo');
    assert.ok(has(student, 'ai.assistant:use') && !has(student, 'ai.insights:read'));
    const teacher = await perms('teacher@greenwood.demo');
    assert.ok(has(teacher, 'ai.assistant:use') && has(teacher, 'ai.insights:read') && !has(teacher, 'ai.analytics:read'));
    assert.ok(has(await perms('principal@greenwood.demo'), 'ai.analytics:read'));
    assert.ok(!has(await perms('parent@greenwood.demo'), 'ai.assistant:use'));
  });
});

// ═══════════════════════════════ Study assistant ═══════════════════════════════
describe('study assistant', () => {
  let photoId: string;
  let conversationId: string;

  it('a material a teacher shares is indexed for the assistant', async () => {
    photoId = await share(cls.teacher, cls.sectionId, 'Photosynthesis', 'photosynthesis.txt',
      'Photosynthesis is how green plants make food. Leaves use sunlight, water and carbon dioxide, and chlorophyll in the chloroplasts captures the light. Oxygen is released.');
    await share(cls6.teacher, cls6.sectionId, 'Magnetism', 'magnets.txt', 'A magnet has a north pole and a south pole. Like poles repel and unlike poles attract. Iron filings show the magnetic field.');
    // Indexing runs in the background after the material is saved.
    let doc = null;
    for (let i = 0; i < 50 && doc?.status !== 'INDEXED'; i++) {
      doc = await runFor(school.id, (tx) => tx.aiDocument.findFirst({ where: { materialId: photoId } }));
      if (doc?.status !== 'INDEXED') await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(doc?.status, 'INDEXED');
    assert.ok(doc!.chunkCount >= 2, 'the title chunk and the file text');
    const chunks = await runFor(school.id, (tx) => tx.aiChunk.findMany({ where: { materialId: photoId }, select: { source: true, content: true }, orderBy: { ordinal: 'asc' } }));
    assert.equal(chunks[1].source, 'photosynthesis.txt');
    assert.match(chunks[1].content, /chloroplasts/);
  });

  it('a student asks and gets an answer citing their class material', async () => {
    const before = llm.requests.length;
    const r = await students[0].client.post('/ai/assistant/ask', { question: 'How do plants make their food?' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.message.mode, 'ANSWERED');
    assert.equal(r.body.message.content, 'Plants make food in their leaves [1].');
    assert.deepEqual(r.body.message.sources.map((x: any) => [x.n, x.materialId, x.source]), [[1, photoId, 'photosynthesis.txt']]);
    assert.equal(r.body.remainingToday, 29);
    conversationId = r.body.conversationId;

    const sent = llm.requests[before].body;
    assert.equal(sent.model, 'claude-opus-5-5');
    assert.match(sent.system, /a student in Class 5/);
    const prompt = sent.messages.at(-1).content as string;
    assert.match(prompt, /chloroplasts/);
    assert.doesNotMatch(prompt, /magnet/i, 'Class 6 material is not searched for a Class 5 student');
  });

  it('a follow-up carries the conversation, and only its owner can read it', async () => {
    const r = await students[0].client.post('/ai/assistant/ask', { question: 'What gas do they release?', conversationId });
    assert.equal(r.status, 201);
    const sent = llm.requests.at(-1).body;
    assert.deepEqual(sent.messages.map((m: any) => m.role), ['user', 'assistant', 'user']);
    assert.equal(sent.messages[0].content, 'How do plants make their food?');

    const mine = await students[0].client.get(`/ai/assistant/conversations/${conversationId}`);
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.messages.map((m: any) => m.role), ['USER', 'ASSISTANT', 'USER', 'ASSISTANT']);
    assert.equal((await students[0].client.get('/ai/assistant/conversations')).body[0].id, conversationId);
    // Not even a classmate, the teacher or the school admin can open it.
    for (const other of [students[1].client, cls.teacher, school.admin]) {
      assert.equal((await other.get(`/ai/assistant/conversations/${conversationId}`)).status, 404);
      assert.equal((await other.post('/ai/assistant/ask', { question: 'continue', conversationId })).status, 404);
      assert.equal((await other.delete(`/ai/assistant/conversations/${conversationId}`)).status, 404);
    }
  });

  it('a question the materials do not cover gets no citations', async () => {
    llm.reply.text = 'Your study materials do not cover this. Ask your teacher.';
    const r = await students[1].client.post('/ai/assistant/ask', { question: 'Why do like magnetic poles repel?' });
    llm.reply.text = 'Plants make food in their leaves [1].';
    assert.equal(r.status, 201);
    assert.equal(r.body.message.mode, 'NO_MATCH');
    assert.deepEqual(r.body.message.sources, []);
    assert.match(llm.requests.at(-1).body.messages.at(-1).content, /no matching passages/);
  });

  it('a teacher can ask about the materials of the classes they teach', async () => {
    const r = await cls6.teacher.post('/ai/assistant/ask', { question: 'Do like poles of a magnet attract?' });
    assert.equal(r.status, 201);
    assert.equal(r.body.message.sources[0]?.source, 'magnets.txt');
    assert.match(llm.requests.at(-1).body.system, /helping teachers/);
  });

  it('parents have no assistant, and a refusal is shown as a refusal', async () => {
    assert.equal((await cls.students[0].parent.post('/ai/assistant/ask', { question: 'How do plants make food?' })).status, 403);
    llm.reply.stop_reason = 'refusal';
    llm.reply.text = '';
    const r = await students[1].client.post('/ai/assistant/ask', { question: 'How do plants make food?' });
    llm.reply.stop_reason = 'end_turn';
    llm.reply.text = 'Plants make food in their leaves [1].';
    assert.equal(r.body.message.mode, 'REFUSED');
  });

  it('the school can switch the assistant off or limit questions per day', async () => {
    assert.equal((await school.admin.patch('/school', { settings: { ai: { assistantDailyLimit: 3 } } })).status, 200);
    const st = (await students[0].client.get('/ai/assistant/status')).body;
    assert.deepEqual([st.enabled, st.dailyLimit, st.remainingToday, st.llmConfigured, st.materials], [true, 3, 1, true, 1]);
    assert.equal((await students[0].client.post('/ai/assistant/ask', { question: 'What is chlorophyll?' })).status, 201);
    const over = await students[0].client.post('/ai/assistant/ask', { question: 'One more?' });
    assert.equal(over.status, 429);
    await school.admin.patch('/school', { settings: { ai: { assistantEnabled: false } } });
    assert.equal((await students[1].client.post('/ai/assistant/ask', { question: 'What is chlorophyll?' })).status, 403);
    await school.admin.patch('/school', { settings: { ai: {} } });
  });

  it('a student deletes their own conversation', async () => {
    assert.equal((await students[0].client.delete(`/ai/assistant/conversations/${conversationId}`)).status, 204);
    assert.equal((await students[0].client.get(`/ai/assistant/conversations/${conversationId}`)).status, 404);
    assert.equal(await runFor(school.id, (tx) => tx.aiMessage.count({ where: { conversationId } })), 0);
  });

  it('the office sees the index and can rebuild it; teachers cannot', async () => {
    const st = await school.admin.get('/ai/admin/status');
    assert.equal(st.status, 200);
    assert.deepEqual([st.body.service.reachable, st.body.service.llmConfigured, st.body.service.embeddingModel], [true, true, 'local-hash-v1']);
    assert.deepEqual([st.body.index.materials, st.body.index.indexed], [2, 2]);
    const again = await school.admin.post('/ai/admin/reindex', {});
    assert.deepEqual([again.body.attempted, again.body.remaining], [0, 0], 'nothing changed, nothing to do');
    const forced = await school.admin.post('/ai/admin/reindex', { force: true });
    assert.deepEqual([forced.body.attempted, forced.body.indexed, forced.body.failed], [2, 2, []]);
    assert.equal((await cls.teacher.get('/ai/admin/status')).status, 403);
    assert.equal((await cls.teacher.post('/ai/admin/reindex', {})).status, 403);
  });

  it('editing a material re-indexes it', async () => {
    const r = await cls.teacher.patch(`/materials/${photoId}`, { description: 'Also read about respiration in plants.' });
    assert.equal(r.status, 200);
    let n = 0;
    for (let i = 0; i < 50 && n === 0; i++) {
      n = await runFor(school.id, (tx) => tx.aiChunk.count({ where: { materialId: photoId, content: { contains: 'respiration' } } }));
      if (!n) await new Promise((res) => setTimeout(res, 100));
    }
    assert.equal(n, 1);
  });
});

// ═══════════════════════════════ Insights ═══════════════════════════════
describe('class insights', () => {
  before(async () => {
    // A struggling student (0) and two steady ones, written straight into the records.
    const ids = cls.students.map((x) => x.id);
    await runFor(school.id, async (tx) => {
      const teacherUser = (await tx.staffProfile.findUniqueOrThrow({ where: { id: cls.teacherStaffId } })).userId;
      for (let d = 1; d <= 10; d++) {
        const session = await tx.attendanceSession.create({ data: { schoolId: school.id, sectionId: cls.sectionId, date: new Date(`${todayIst(-d)}T00:00:00Z`), markedById: teacherUser } });
        await tx.attendanceRecord.createMany({ data: ids.map((id, i) => ({ schoolId: school.id, sessionId: session.id, studentId: id, status: i === 0 && d <= 6 ? 'ABSENT' : 'PRESENT' })) });
      }
      const cat = await tx.examCategory.findFirstOrThrow({ orderBy: { sortOrder: 'asc' } });
      const exams = [['Unit Test 1', -60, [60, 82, 71]], ['Unit Test 2', -20, [20, 80, 70]]] as const;
      for (const [name, offset, marks] of exams) {
        const exam = await tx.exam.create({ data: { schoolId: school.id, academicYearId: cls.academicYearId, examCategoryId: cat.id, name, startDate: new Date(`${todayIst(offset)}T00:00:00Z`), endDate: new Date(`${todayIst(offset + 2)}T00:00:00Z`) } });
        const paper = await tx.examPaper.create({ data: { schoolId: school.id, examId: exam.id, gradeId: cls.gradeId, subjectId: sciId, date: new Date(`${todayIst(offset)}T00:00:00Z`), startTime: '09:00', durationMins: 60, maxMarks: 100, passingMarks: 33 } });
        await tx.examMark.createMany({ data: ids.map((id, i) => ({ schoolId: school.id, paperId: paper.id, studentId: id, marksObtained: marks[i], enteredById: teacherUser })) });
      }
      for (let h = 0; h < 4; h++) {
        const hw = await tx.homework.create({ data: { schoolId: school.id, academicYearId: cls.academicYearId, sectionId: cls.sectionId, subjectId: sciId, createdById: cls.teacherStaffId, title: `Worksheet ${h + 1}`, instructions: 'Do it', assignedOn: new Date(`${todayIst(-10 - h)}T00:00:00Z`), dueAt: new Date(Date.now() - (h + 1) * 86_400_000) } });
        await tx.homeworkSubmission.createMany({ data: ids.slice(1).map((id) => ({ schoolId: school.id, homeworkId: hw.id, studentId: id, status: 'SUBMITTED' as const, submittedAt: new Date() })) });
      }
    });
  });

  it('flags the student who needs attention, with the reasons', async () => {
    const list = await cls.teacher.get('/ai/insights/sections');
    assert.deepEqual(list.body.map((x: any) => [x.id, x.isClassTeacher]), [[cls.sectionId, true]]);
    const r = await cls.teacher.get(`/ai/insights/sections/${cls.sectionId}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [first, ...rest] = r.body.students;
    assert.equal(first.studentId, cls.students[0].id);
    assert.equal(first.level, 'HIGH');
    assert.deepEqual(first.flags.map((f: any) => f.code), ['ATTENDANCE', 'LOW_MARKS', 'DECLINING', 'HOMEWORK']);
    assert.equal(first.flags[0].detail, 'Attendance 40% in the last 30 days (below 75%)');
    assert.equal(first.flags[2].detail, 'Down 40 points from Unit Test 1 (60% → 20%)');
    assert.deepEqual(rest.map((x: any) => x.level), ['LOW', 'LOW']);
    assert.deepEqual(r.body.summary.flagged, { high: 1, medium: 0 });
    assert.equal(r.body.summary.latestExam.averagePercent, 56.7);
    assert.match(r.body.highlights[0], /^1 student needs attention first\.$/);
  });

  it('teachers see only their classes; families and students none', async () => {
    assert.equal((await cls6.teacher.get(`/ai/insights/sections/${cls.sectionId}`)).status, 404);
    assert.equal((await cls.students[0].parent.get(`/ai/insights/sections/${cls.sectionId}`)).status, 403);
    assert.equal((await students[0].client.get('/ai/insights/sections')).status, 403);
    assert.equal((await school.admin.get(`/ai/insights/sections/${cls.sectionId}`)).status, 200);
  });

  it('the written summary never sends student names to the model', async () => {
    llm.reply.text = '- S1 has missed 6 of the last 10 days and scored 20% in Unit Test 2; talk to S1\'s family this week.';
    const r = await cls.teacher.post(`/ai/insights/sections/${cls.sectionId}/summary`);
    llm.reply.text = 'Plants make food in their leaves [1].';
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const name = `Pupil1 ${(await runFor(school.id, (tx) => tx.student.findUniqueOrThrow({ where: { id: cls.students[0].id } }))).lastName}`;
    assert.equal(r.body.summary, `- ${name} has missed 6 of the last 10 days and scored 20% in Unit Test 2; talk to ${name}'s family this week.`);
    const sent = JSON.stringify(llm.requests.at(-1).body);
    assert.doesNotMatch(sent, /Pupil/);
    assert.match(sent, /S1/);
  });

  it('pure rules: thresholds and levels', async () => {
    const { assess, DEFAULT_RULES } = await import('../src/modules/ai/insights.js');
    const rules = { ...DEFAULT_RULES, attendanceShortagePercent: 75 };
    const base = { studentId: 'x', name: 'x', rollNumber: 1, attendance: { recentPercent: 90, recentDays: 20, yearPercent: 90, yearDays: 60 }, exams: [], homework: { due: 0, submitted: 0, late: 0 } };
    assert.equal(assess(base, rules).level, 'LOW');
    // Too few recent days: the year's figure is used.
    const few = assess({ ...base, attendance: { recentPercent: 0, recentDays: 2, yearPercent: 80, yearDays: 60 } }, rules);
    assert.equal(few.flags.length, 0);
    const slightly = assess({ ...base, attendance: { recentPercent: 70, recentDays: 20, yearPercent: 70, yearDays: 60 } }, rules);
    assert.deepEqual([slightly.level, slightly.score], ['MEDIUM', 2]);
    const failedOne = assess({ ...base, exams: [{ examId: 'e', name: 'T1', startDate: '', percent: 55, failedPapers: 1, papers: 5 }] }, rules);
    assert.deepEqual(failedOne.flags.map((f) => f.detail), ['Below the pass mark in 1 of 5 subjects in T1']);
    assert.equal(assess({ ...base, homework: { due: 2, submitted: 0, late: 0 } }, rules).flags.length, 0, 'too few tasks to judge');
  });

  it('pure helpers: highlights wording and material labels', async () => {
    const { classHighlights, DEFAULT_RULES } = await import('../src/modules/ai/insights.js');
    const { materialLabel } = await import('../src/modules/ai/assistant.controller.js');
    const rules = { ...DEFAULT_RULES, attendanceShortagePercent: 75 };
    const c = { className: '5 A', students: 30, averageAttendance: 70, latestExam: null, homeworkCompletion: null };
    assert.deepEqual(classHighlights({ ...c, flagged: { high: 0, medium: 4 } }, rules), ['4 students have one concern each; nobody needs urgent attention.', "Class attendance is 70%, below the school's 75% mark."]);
    assert.equal(classHighlights({ ...c, flagged: { high: 2, medium: 1 } }, rules)[0], '2 students need attention first and 1 more has one concern.');
    assert.equal(classHighlights({ ...c, flagged: { high: 0, medium: 0 } }, rules)[0], 'No student is flagged by the attendance, marks or homework rules.');
    const m = { chapter: 'Motion', subject: { name: 'Science' }, grade: { name: 'Class 7' } };
    assert.equal(materialLabel({ ...m, title: 'Motion: notes' }), 'Science (Class 7) · Motion: notes');
    assert.equal(materialLabel({ ...m, title: 'Worksheet 2' }), 'Science (Class 7) · Motion: Worksheet 2');
  });
});

// ═══════════════════════════════ Analytics ═══════════════════════════════
describe('school analytics', () => {
  it('the principal sees school figures and highlights', async () => {
    const p = await loginAs(s.base, 'GREENWOOD', 'principal@greenwood.demo');
    const r = await p.get('/ai/analytics/overview');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.students.active > 0);
    assert.ok(r.body.attendance.byClass.length > 0 && r.body.attendance.last30Days > 0);
    assert.ok(r.body.results.averagePercent > 0 && r.body.results.bySubject.length > 0);
    assert.ok(r.body.fees.billedPaise > 0 && r.body.admissions && r.body.library && r.body.staff);
    assert.ok(r.body.studentsNeedingAttention.high + r.body.studentsNeedingAttention.medium > 0);
    assert.ok(r.body.highlights.some((h: string) => h.startsWith('Attendance over the last 30 days')));
  });

  it('each block follows the user\'s existing access', async () => {
    const coord = await loginAs(s.base, 'GREENWOOD', 'academic@greenwood.demo');
    const r = await coord.get('/ai/analytics/overview');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.fees, r.body.admissions, r.body.library, r.body.staff], [null, null, null, null], 'no fee, admission, library or HR access');
    assert.ok(r.body.results);
    for (const email of ['teacher@greenwood.demo', 'accounts@greenwood.demo', 'student@greenwood.demo']) {
      assert.equal((await (await loginAs(s.base, 'GREENWOOD', email)).get('/ai/analytics/overview')).status, 403, email);
    }
  });

  it('the briefing sends aggregates only', async () => {
    llm.reply.text = '- Attendance is steady.';
    const p = await loginAs(s.base, 'GREENWOOD', 'principal@greenwood.demo');
    const r = await p.post('/ai/analytics/briefing');
    llm.reply.text = 'Plants make food in their leaves [1].';
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.available, r.body.summary], [true, '- Attendance is steady.']);
    const sent = llm.requests.at(-1).body;
    assert.match(sent.system, /principal/);
    const facts = sent.messages[0].content as string;
    assert.match(facts, /"byClass"/);
    assert.doesNotMatch(facts, /studentId|firstName|admissionNumber/);
  });

  it('insights can be switched off', async () => {
    await school.admin.patch('/school', { settings: { ai: { insightsEnabled: false } } });
    assert.equal((await cls.teacher.get(`/ai/insights/sections/${cls.sectionId}`)).status, 403);
    assert.equal((await school.admin.get('/ai/analytics/overview')).status, 403);
    await school.admin.patch('/school', { settings: { ai: {} } });
  });
});
