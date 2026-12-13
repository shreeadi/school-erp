import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { SMTPServer } from 'smtp-server';
import { buildClass, loginAs, provisionSchool, startServer, todayIst, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Phase 6: notifications. Events write to the in-app inbox and queue email, SMS
 * and WhatsApp copies; the dispatcher sends them through real protocol stubs:
 * an SMTP server, Twilio's Messages API and Meta's WhatsApp Cloud API.
 */
type Built = Awaited<ReturnType<typeof buildClass>>;

const mail: { to: string[]; raw: string }[] = [];
const twilio: { To: string; From: string; Body: string }[] = [];
const whatsapp: any[] = [];
let twilioMode: 'ok' | 'transient' | 'permanent' = 'ok';
let smtp: SMTPServer;
let http: Server;
let s: TestServer;
let school: FreshSchool;
let cls: Built;

function listen(server: { listen: (port: number, host: string, cb: () => void) => unknown }) {
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
}

before(async () => {
  smtp = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS'], logger: false,
    onData(stream, session, cb) {
      let raw = '';
      stream.on('data', (c) => { raw += c.toString(); });
      stream.on('end', () => { mail.push({ to: session.envelope.rcptTo.map((r) => r.address), raw }); cb(); });
    },
  });
  await listen(smtp.server as any);
  http = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url?.includes('/Messages.json')) {
      assert.match(req.headers.authorization ?? '', /^Basic /);
      if (twilioMode === 'transient') { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: 'Service unavailable' })); return; }
      if (twilioMode === 'permanent') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code: 21211, message: 'Invalid To number' })); return; }
      twilio.push(Object.fromEntries(new URLSearchParams(body)) as any);
      res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ sid: `SM${twilio.length}` }));
      return;
    }
    if (req.url?.endsWith('/messages')) {
      assert.equal(req.headers.authorization, 'Bearer test-wa-token');
      whatsapp.push(JSON.parse(body));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ messages: [{ id: `wamid.${whatsapp.length}` }] }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await listen(http);
  const httpBase = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    EMAIL_DRIVER: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: String((smtp.server.address() as AddressInfo).port), SMTP_SECURE: 'false', EMAIL_FROM: 'Test School <office@test.school>',
    SMS_DRIVER: 'twilio', TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'secret', TWILIO_SMS_FROM: '+15550000000', TWILIO_API_URL: httpBase,
    WHATSAPP_DRIVER: 'meta', WHATSAPP_PHONE_NUMBER_ID: '1055', WHATSAPP_ACCESS_TOKEN: 'test-wa-token', WHATSAPP_API_URL: httpBase,
    APP_URL: 'https://erp.example.test',
  });
  s = await startServer();
  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 2 });
});
after(async () => {
  await s.app.close();
  http.close();
  await new Promise<void>((r) => smtp.close(() => r()));
});

const inbox = async (c: { get: (p: string) => Promise<any> }, q = '') => (await c.get(`/notifications${q}`)).body;
const dispatch = async () => {
  const r = await school.admin.post('/notifications/dispatch');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { sent: number; failed: number; retried: number };
};

// ═══════════════════════════════ Pure rules ═══════════════════════════════
describe('notification texts and rules', () => {
  it('every template has all five languages with the same placeholders', async () => {
    const { TEMPLATES, LOCALES } = await import('../src/modules/notifications/templates.js');
    const holes = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const [key, t] of Object.entries(TEMPLATES)) {
      for (const l of LOCALES) {
        const text = (t as any)[l];
        assert.ok(text?.title && text?.body, `${key} has ${l}`);
        assert.equal(holes(text.title + text.body), holes(t.en.title + t.en.body), `${key} ${l} uses the same placeholders`);
      }
    }
  });

  it('renders in the reader\'s language, formats dates for it and tidies empty placeholders', async () => {
    const { render, toLocale } = await import('../src/modules/notifications/templates.js');
    const d = new Date('2026-12-15T00:00:00Z');
    assert.equal(render('attendance.absent', 'en', { student: 'Asha', date: d }).body.startsWith('Asha was marked absent on 15 Dec 2026'), true);
    assert.match(render('attendance.absent', 'hi', { student: 'Asha', date: d }).title, /अनुपस्थित/);
    assert.match(render('attendance.absent', 'ta', { student: 'Asha', date: d }).title, /வரவில்லை/);
    assert.equal(render('leave.student_rejected', 'en', { student: 'A', from: d, to: d, note: '' }).body, 'The leave from 15 Dec 2026 to 15 Dec 2026 was not approved.');
    assert.equal(toLocale('en-IN'), 'en');
    assert.equal(toLocale('ta-IN'), 'ta');
    assert.equal(toLocale('fr'), 'en');
    assert.equal(toLocale(null), 'en');
  });

  it('turns stored phone numbers into E.164, or refuses them', async () => {
    const { toE164 } = await import('../src/modules/notifications/templates.js');
    assert.equal(toE164('98450 12345'), '+919845012345');
    assert.equal(toE164('+91 98450-12345'), '+919845012345');
    assert.equal(toE164('919845012345'), '+919845012345');
    assert.equal(toE164('09845012345'), '+919845012345');
    assert.equal(toE164('+44 20 7946 0958'), '+442079460958');
    assert.equal(toE164('12345'), null);
    assert.equal(toE164(''), null);
  });

  it('reads school settings with safe defaults and keeps SMS-length texts short', async () => {
    const { parseNotificationSettings, shortText } = await import('../src/modules/notifications/templates.js');
    const d = parseNotificationSettings(undefined);
    assert.deepEqual(d.channels, { EMAIL: true, SMS: true, WHATSAPP: false });
    assert.deepEqual(d.routing.HOMEWORK, []);
    assert.deepEqual(d.reminders, { enabled: true, feeDaysBefore: 3, libraryDaysBefore: 1 });
    const c = parseNotificationSettings({ channels: { SMS: false }, routing: { FEES: ['EMAIL', 'PIGEON'] }, reminders: { feeDaysBefore: 99 } });
    assert.equal(c.channels.SMS, false);
    assert.deepEqual(c.routing.FEES, ['EMAIL']);
    assert.equal(c.reminders.feeDaysBefore, 3, 'out-of-range values fall back');
    const t = shortText('Title', 'x'.repeat(1000), 'https://a.test/fees', 160);
    assert.ok(t.length <= 160 && t.endsWith(' https://a.test/fees'));
  });

  it('retries back off and stop', async () => {
    const { retryDelayMs, MAX_ATTEMPTS } = await import('../src/modules/notifications/notifications.service.js');
    assert.deepEqual([1, 2, 3, 9].map(retryDelayMs), [60_000, 300_000, 1_800_000, 1_800_000]);
    assert.equal(MAX_ATTEMPTS, 4);
  });
});

// ═══════════════════════════════ Database ═══════════════════════════════
describe('phase 6 database rules', () => {
  it('the notification tables return nothing without a tenant', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    for (const n of [await prisma.notification.count(), await prisma.notificationDelivery.count(), await prisma.notificationPreference.count()]) assert.equal(n, 0);
  });

  it('the migration grants existing schools the same notification permissions as new schools get', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261216090000_notifications/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => g.permission.startsWith('notifications')).map((g) => `${r.key} ${g.permission} ${g.scope}`)));
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
    const principal = await loginAs(s.base, 'GREENWOOD', 'principal@greenwood.demo');
    assert.equal((await principal.get('/notifications/settings')).status, 200, 'seeded schools got the permission');
  });
});

// ═══════════════════════════════ Workflows ═══════════════════════════════
describe('notifications end to end', () => {
  it('only the school office manages channels; everyone has an inbox', async () => {
    assert.equal((await cls.teacher.get('/notifications/settings')).status, 403);
    assert.equal((await cls.students[0].parent.post('/notifications/dispatch')).status, 403);
    assert.equal((await cls.teacher.get('/notifications')).status, 200);
    const st = (await school.admin.get('/notifications/settings')).body;
    assert.deepEqual(st.providers.map((p: any) => `${p.channel}:${p.driver}`), ['EMAIL:smtp', 'SMS:twilio', 'WHATSAPP:meta']);
    assert.equal(st.channels.WHATSAPP, false, 'WhatsApp is off until the school turns it on');
    const bad = await school.admin.put('/notifications/settings', { routing: { FEES: ['FAX'] } });
    assert.equal(bad.status, 400);
    const ok = await school.admin.put('/notifications/settings', { channels: { WHATSAPP: true } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.channels.WHATSAPP, true);
  });

  it('a child marked absent today alerts that child\'s parents by inbox, email, SMS and WhatsApp, once', async () => {
    const [a, b] = cls.students;
    const entries = [{ studentId: a.id, status: 'ABSENT' }, { studentId: b.id, status: 'PRESENT' }];
    const r = await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: todayIst(), entries });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mine = await inbox(a.parent);
    const n = mine.items.find((x: any) => x.category === 'ATTENDANCE');
    assert.ok(n, 'the absent child\'s parent is told');
    assert.match(n.title, /Pupil1 .* is absent today/);
    assert.equal(n.link, '/attendance');
    assert.equal(mine.unread >= 1, true);
    assert.equal((await inbox(b.parent)).items.filter((x: any) => x.category === 'ATTENDANCE').length, 0, 'the present child\'s parent is not');

    const sent = await dispatch();
    assert.equal(sent.sent, 3, JSON.stringify(sent));
    const email = mail.find((m) => m.to.includes(a.parentEmail));
    assert.ok(email, 'the parent got an email');
    const decoded = email.raw.replace(/=\r?\n/g, '');
    assert.match(decoded, /^Subject: .*absent today/m);
    assert.ok(decoded.includes('https://erp.example.test/attendance'), 'with a link into the app');
    const sms = twilio.find((t) => t.To === '+919800010000');
    assert.ok(sms && /absent today/.test(sms.Body) && sms.From === '+15550000000', JSON.stringify(twilio));
    const wa = whatsapp.find((w) => w.to === '919800010000');
    assert.ok(wa && wa.type === 'text' && /absent today/.test(wa.text.body));
    const log = (await school.admin.get('/notifications/deliveries?channel=SMS')).body;
    assert.equal(log[0].status, 'SENT');
    assert.equal(log[0].provider, 'twilio');
    assert.equal(log[0].providerMessageId, `SM${twilio.length}`);

    // Correcting the roll later the same day does not alert again.
    entries[1].status = 'ABSENT';
    await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: todayIst(), entries });
    entries[1].status = 'PRESENT';
    await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: todayIst(), entries });
    entries[1].status = 'ABSENT';
    await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: todayIst(), entries });
    assert.equal((await inbox(a.parent)).items.filter((x: any) => x.category === 'ATTENDANCE').length, 1);
    assert.equal((await inbox(b.parent)).items.filter((x: any) => x.category === 'ATTENDANCE').length, 1, 'b is told once, however often the roll changes');
    await dispatch();
  });

  it('marking a past day does not alert anyone', async () => {
    const entries = cls.students.map((x) => ({ studentId: x.id, status: 'ABSENT' }));
    const r = await cls.teacher.put('/attendance/roll', { sectionId: cls.sectionId, date: todayIst(-1), entries });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const atts = (await inbox(cls.students[0].parent)).items.filter((x: any) => x.category === 'ATTENDANCE');
    assert.equal(atts.length, 1);
  });

  it('each parent reads in their own language and can turn channels off', async () => {
    const [a, b] = cls.students;
    const prefs = await b.parent.put('/notifications/preferences', { locale: 'hi' });
    assert.equal(prefs.status, 200);
    assert.equal((await b.parent.put('/notifications/preferences', { locale: 'fr' })).status, 400);
    assert.equal((await b.parent.get('/auth/me')).body.user.locale, 'hi');
    assert.equal((await a.parent.put('/notifications/preferences', { optOut: ['ANNOUNCEMENT:EMAIL', 'HOMEWORK:FAX'] })).status, 400);
    assert.equal((await a.parent.put('/notifications/preferences', { optOut: ['ANNOUNCEMENT:EMAIL'] })).status, 200);
    const p = (await a.parent.get('/notifications/preferences')).body;
    assert.deepEqual(p.categories.find((c: any) => c.category === 'ANNOUNCEMENT').channels, [{ channel: 'EMAIL', enabled: false }]);
    assert.equal(p.contact.phone, '+919800010000');

    const before = mail.length;
    const ann = await school.admin.post('/announcements', { title: 'Sports day', body: 'Sports day is on Friday. Wear the house T-shirt.', audience: 'GUARDIANS' });
    assert.equal(ann.status, 201, JSON.stringify(ann.body));
    const hiNote = (await inbox(b.parent)).items.find((x: any) => x.category === 'ANNOUNCEMENT');
    assert.equal(hiNote.title, 'सूचना: Sports day');
    const enNote = (await inbox(a.parent)).items.find((x: any) => x.category === 'ANNOUNCEMENT');
    assert.equal(enNote.title, 'Notice: Sports day');
    assert.equal((await inbox(cls.teacher)).items.filter((x: any) => x.category === 'ANNOUNCEMENT').length, 0, 'staff are not in a parents-only notice');
    await dispatch();
    const newMail = mail.slice(before);
    assert.ok(newMail.some((m) => m.to.includes(b.parentEmail)), 'the other parent still gets the email');
    assert.ok(!newMail.some((m) => m.to.includes(a.parentEmail)), 'the parent who turned notice emails off does not');
  });

  it('homework reaches students and parents in the app only, and results reach both when published', async () => {
    const subjectId = (await school.admin.post('/academics/subjects', { code: 'MATH', name: 'Mathematics' })).body.id;
    await school.admin.put('/academics/curriculum', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, subjects: [{ subjectId }] });
    assert.equal((await school.admin.post(`/staff/${cls.teacherStaffId}/assignments`, { sectionId: cls.sectionId, subjectId })).status, 201);
    const before = { mail: mail.length, sms: twilio.length };
    const hw = await cls.teacher.post('/homework', { sectionId: cls.sectionId, subjectId, title: 'Fractions worksheet', instructions: 'Page 12', dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    assert.equal(hw.status, 201, JSON.stringify(hw.body));
    const n = (await inbox(cls.students[0].parent)).items.find((x: any) => x.category === 'HOMEWORK');
    assert.equal(n.title, 'New Mathematics homework');
    assert.match(n.body, /^Fractions worksheet\. Due on /);
    await dispatch();
    assert.equal(mail.length, before.mail, 'homework is in-app only by default');
    assert.equal(twilio.length, before.sms);

    // Results: an exam with one paper, marks entered, then published.
    const cat = (await school.admin.get('/grading/exam-categories')).body;
    const catId = (cat.items ?? cat)[0]?.id;
    assert.ok(catId, 'the school has an exam category from its board template');
    const exam = await school.admin.post('/exams', { examCategoryId: catId, name: 'Unit test 1', startDate: todayIst(-3), endDate: todayIst(-2) });
    assert.equal(exam.status, 201, JSON.stringify(exam.body));
    const papers = await school.admin.put(`/exams/${exam.body.id}/papers`, { papers: [{ gradeId: cls.gradeId, subjectId, date: todayIst(-3), startTime: '09:00', durationMins: 60, maxMarks: 50 }] });
    assert.equal(papers.status, 200, JSON.stringify(papers.body));
    const paperId = (papers.body.papers ?? papers.body)[0].id;
    const marks = await cls.teacher.put(`/exams/${exam.body.id}/papers/${paperId}/marks`, { sectionId: cls.sectionId, entries: cls.students.map((x, i) => ({ studentId: x.id, marks: 30 + i })) });
    assert.equal(marks.status, 200, JSON.stringify(marks.body));
    const pub = await school.admin.post(`/exams/${exam.body.id}/publish`, {});
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    const res = (await inbox(cls.students[0].parent, '?category=RESULTS')).items;
    assert.equal(res.length, 1);
    assert.match(res[0].body, /Unit test 1 for Pupil1/);
    assert.match((await inbox(cls.students[1].parent, '?category=RESULTS')).items[0].body, /Unit test 1 के परिणाम/);
  });

  it('a staff leave decision reaches the staff member', async () => {
    const lt = await school.admin.post('/hr/leave-types', { code: 'CL', name: 'Casual leave', annualDays: 12 });
    assert.equal(lt.status, 201, JSON.stringify(lt.body));
    let from = todayIst(7);
    while ([0].includes(new Date(`${from}T00:00:00Z`).getUTCDay())) from = new Date(new Date(`${from}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
    const req = await cls.teacher.post('/hr/leave', { leaveTypeId: lt.body.id, fromDate: from, toDate: from, reason: 'Wedding' });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    const rev = await school.admin.post(`/hr/leave/${req.body.id}/review`, { decision: 'REJECTED', note: 'Exams that week' });
    assert.equal(rev.status, 201, JSON.stringify(rev.body));
    const n = (await inbox(cls.teacher)).items.find((x: any) => x.category === 'LEAVE');
    assert.equal(n.title, 'Your leave was not approved');
    assert.match(n.body, /Casual leave .* Exams that week$/);
  });

  it('a fee payment sends the parent a receipt, and the morning reminder warns of dues once', async () => {
    const head = (await school.admin.post('/fees/heads', { name: 'Tuition fee', code: 'TUITION' })).body.id;
    const st = await school.admin.post('/fees/structures', {
      academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'Annual fees',
      installments: [{ name: 'Term 1', dueDate: todayIst(2), lines: [{ feeHeadId: head, amountPaise: 500_000 }] }],
    });
    assert.equal(st.status, 201, JSON.stringify(st.body));
    assert.equal((await school.admin.post(`/fees/structures/${st.body.id}/generate`)).status, 201);
    const [a, b] = cls.students;
    const inv = (await school.admin.get(`/fees/invoices?studentId=${a.id}`)).body.items[0];
    const pay = await school.admin.post(`/fees/invoices/${inv.id}/payments`, { amountPaise: 500_000, method: 'UPI', reference: 'UPI123' });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    const receipt = (await inbox(a.parent)).items.find((x: any) => x.category === 'FEES');
    assert.match(receipt.title, /Payment received: ₹5,000\.00/);
    assert.equal(receipt.link, `/fees/receipts/${pay.body.id}`);

    const r1 = await school.admin.post('/notifications/reminders/run');
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.fees, 1, 'only the unpaid invoice is due');
    const due = (await inbox(b.parent, '?category=FEES')).items;
    assert.equal(due.length, 1);
    assert.match(due[0].title, /शुल्क देय$/, 'in the parent\'s own language (Hindi, set earlier)');
    assert.match(due[0].body, /₹5,000\.00/);
    assert.equal((await inbox(a.parent, '?category=FEES')).items.length, 1, 'the paid family gets no reminder');
    await school.admin.post('/notifications/reminders/run');
    assert.equal((await inbox(b.parent, '?category=FEES')).items.length, 1, 'running again sends nothing new');
    await dispatch();
  });

  it('transient provider errors are retried later; permanent ones fail and can be queued again', async () => {
    twilioMode = 'transient';
    await school.admin.put('/notifications/settings', { channels: { EMAIL: false, WHATSAPP: false } });
    const t = await school.admin.post('/notifications/test', { sendNow: false });
    assert.equal(t.status, 200);
    // The admin has no phone: nothing goes to SMS. Send a notice to a parent instead.
    await school.admin.put('/notifications/settings', { routing: { ANNOUNCEMENT: ['SMS'] } });
    await school.admin.post('/announcements', { title: 'Bus delay', body: 'Buses are 20 minutes late today.', audience: 'GUARDIANS', sectionIds: [cls.sectionId] });
    let r = await dispatch();
    assert.equal(r.retried, 2, JSON.stringify(r));
    let log = (await school.admin.get('/notifications/deliveries?status=QUEUED&channel=SMS')).body;
    assert.equal(log.length, 2);
    assert.equal(log[0].attempts, 1);
    assert.match(log[0].error, /503/);

    // Pretend the wait has passed, then the provider refuses the number for good.
    const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
    await s.app.get(TenantDb).runFor(school.id, (tx) => tx.notificationDelivery.updateMany({ where: { status: 'QUEUED' }, data: { nextAttemptAt: new Date() } }));
    twilioMode = 'permanent';
    r = await dispatch();
    assert.equal(r.failed, 2, JSON.stringify(r));
    log = (await school.admin.get('/notifications/deliveries?status=FAILED')).body;
    assert.match(log[0].error, /21211/);
    twilioMode = 'ok';
    assert.equal((await school.admin.post(`/notifications/deliveries/${log[0].id}/retry`)).status, 200);
    assert.equal((await school.admin.post(`/notifications/deliveries/${log[0].id}/retry`)).status, 404, 'only failed messages can be retried');
    r = await dispatch();
    assert.equal(r.sent, 1);
    await school.admin.put('/notifications/settings', { channels: { EMAIL: true, WHATSAPP: true }, routing: { ANNOUNCEMENT: ['EMAIL'] } });
  });

  it('read state is per user, and nobody can touch another person\'s notifications', async () => {
    const p = cls.students[0].parent;
    const mine = await inbox(p);
    const first = mine.items[0];
    assert.equal((await cls.students[1].parent.post(`/notifications/${first.id}/read`)).status, 404);
    const greenwood = await loginAs(s.base, 'GREENWOOD', 'admin@greenwood.demo');
    assert.equal((await greenwood.post(`/notifications/${first.id}/read`)).status, 404, 'not across schools either');
    assert.equal((await p.post(`/notifications/${first.id}/read`)).status, 200);
    assert.equal((await p.get('/notifications/unread-count')).body.unread, mine.unread - 1);
    assert.equal((await inbox(p, '?unread=true')).items.some((x: any) => x.id === first.id), false);
    await p.post('/notifications/read-all');
    assert.equal((await p.get('/notifications/unread-count')).body.unread, 0);
    const log = (await greenwood.get('/notifications/deliveries')).body;
    assert.ok(!log.some((d: any) => d.recipient === cls.students[0].parentEmail), 'another school\'s delivery log never shows this school');
  });
});
