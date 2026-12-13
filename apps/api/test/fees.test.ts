import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { buildClass, Client, loginAs, provisionSchool, startServer, todayIst, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Phase 3: fees and payments. Runs in a freshly provisioned school so every
 * amount can be checked to the paisa. Razorpay is replaced by a local stub
 * that speaks its REST API (orders, refunds), so the real gateway code runs;
 * signatures are computed here exactly as Razorpay computes them.
 */
const KEY_ID = 'rzp_test_StubKey1234';
const KEY_SECRET = 'stub-key-secret-for-tests';
const WEBHOOK_SECRET = 'stub-webhook-secret-for-tests';

interface StubCall { method: string; path: string; auth: string | undefined; body: any }
const calls: StubCall[] = [];
let stubMode: 'ok' | 'down' = 'ok';
const RUN = uniqueStamp(); // gateway payment ids are unique across schools, so each run uses fresh ones
let stub: Server;

let s: TestServer;
let school: FreshSchool;
let cls: Awaited<ReturnType<typeof buildClass>>;
let accountant: Client;
let tuition: string;
let lab: string;
let structureId: string;
let order: any; // the first online checkout, shared by the payment and refund tests
const stamp = uniqueStamp().toLowerCase();
const today = todayIst();

const sign = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');
const rupees = (r: number) => Math.round(r * 100);

async function readBody(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : undefined;
}

async function webhook(body: unknown, secret = WEBHOOK_SECRET): Promise<{ status: number; body: any }> {
  const raw = JSON.stringify(body);
  const res = await fetch(`${s.base}/api/v1/fees/razorpay/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sign(secret, raw) }, body: raw });
  return { status: res.status, body: await res.json().catch(() => undefined) };
}

function capturedEvent(orderId: string, paymentId: string, amount: number) {
  return { entity: 'event', event: 'payment.captured', payload: { payment: { entity: { id: paymentId, entity: 'payment', order_id: orderId, amount, currency: 'INR', status: 'captured', notes: {} } } } };
}

/** All invoices of a student, in due-date order. */
async function invoicesOf(c: Client, studentId: string) {
  const r = await c.get(`/fees/invoices?studentId=${studentId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.items as any[];
}

before(async () => {
  stub = createServer(async (req, res) => {
    const body = await readBody(req);
    calls.push({ method: req.method!, path: req.url!, auth: req.headers.authorization, body });
    res.setHeader('content-type', 'application/json');
    if (stubMode === 'down') { res.statusCode = 500; res.end(JSON.stringify({ error: { description: 'Stub is down' } })); return; }
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`) { res.statusCode = 401; res.end('{}'); return; }
    if (req.method === 'POST' && req.url === '/v1/orders') {
      res.end(JSON.stringify({ id: `order_${uniqueStamp()}${calls.length}`, entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, status: 'created', notes: body.notes }));
      return;
    }
    const refund = /^\/v1\/payments\/(pay_[A-Za-z0-9]+)\/refund$/.exec(req.url ?? '');
    if (req.method === 'POST' && refund) { res.end(JSON.stringify({ id: `rfnd_${uniqueStamp()}`, entity: 'refund', amount: body.amount, payment_id: refund[1], status: 'processed' })); return; }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RAZORPAY_API_URL: `http://127.0.0.1:${(stub.address() as AddressInfo).port}`,
  });

  s = await startServer();
  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 3 });
  const email = `accounts.${stamp}@${school.code.toLowerCase()}.test`;
  const acc = await school.admin.post('/staff', { fullName: 'Fee Accountant', email, employeeCode: `A${stamp}`.slice(0, 20), designation: 'Accountant', staffType: 'NON_TEACHING', roleKeys: ['ACCOUNTANT'] });
  assert.equal(acc.status, 201, JSON.stringify(acc.body));
  accountant = await loginAs(s.base, school.code, email, acc.body.temporaryPassword);
});
after(async () => {
  await s.app.close();
  stub.close();
});

describe('fee tables are tenant-isolated', () => {
  it('return nothing without a tenant and refuse rows for another school', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
    const prisma = s.app.get(PrismaService);
    assert.equal(await prisma.feeHead.count(), 0);
    assert.equal(await prisma.feePayment.count(), 0);
    const green = await prisma.school.findUniqueOrThrow({ where: { code: 'GREENWOOD' } });
    await assert.rejects(s.app.get(TenantDb).runFor(green.id, (tx) => tx.feeHead.create({ data: { schoolId: school.id, name: 'Smuggled', code: 'SMUGGLE' } })));
  });

  it('existing schools get the same fees:pay grants as new ones', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261213150000_fees/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => g.permission === 'fees:pay').map((g) => `${r.key} ${g.permission} ${g.scope}`)));
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
    // And the seeded schools (provisioned before the migration) really have it.
    const parent = await loginAs(s.base, 'GREENWOOD', 'parent@greenwood.demo');
    assert.deepEqual((await parent.get('/auth/me')).body.permissions['fees:pay'], ['LINKED']);
  });
});

describe('fee setup', () => {
  it('creates fee heads; only the fee office may', async () => {
    const t = await accountant.post('/fees/heads', { name: 'Tuition fee', code: 'tuition' });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    assert.equal(t.body.code, 'TUITION');
    tuition = t.body.id;
    lab = (await accountant.post('/fees/heads', { name: 'Lab fee', code: 'LAB' })).body.id;
    assert.equal((await accountant.post('/fees/heads', { name: 'Again', code: 'TUITION' })).status, 409);
    assert.equal((await cls.teacher.post('/fees/heads', { name: 'X', code: 'XX' })).status, 403);
    assert.equal((await cls.teacher.get('/fees/heads')).status, 403);
    assert.equal((await cls.students[0].parent.get('/fees/heads')).status, 403, 'parents read only their own invoices');
  });

  it('validates structures: due dates in the year, known and active heads, each head once', async () => {
    const base = { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: `Bad ${stamp}` };
    const line = (feeHeadId: string, amountPaise = rupees(100)) => ({ feeHeadId, amountPaise });
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: todayIst(400), lines: [line(tuition)] }] })).status, 400);
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line('00000000-0000-4000-8000-000000000000')] }] })).status, 400);
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line(tuition), line(tuition)] }] })).status, 400);
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line(tuition, 0)] }] })).status, 400);
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line(tuition, 10.5)] }] })).status, 400, 'paise are whole numbers');
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line(tuition)] }, { name: 't1', dueDate: today, lines: [line(lab)] }] })).status, 400);
    const old = (await accountant.post('/fees/heads', { name: 'Old head', code: 'OLD' })).body.id;
    await accountant.patch(`/fees/heads/${old}`, { isActive: false });
    assert.equal((await accountant.post('/fees/structures', { ...base, installments: [{ name: 'T1', dueDate: today, lines: [line(old)] }] })).status, 400);
  });

  it('creates a structure with installments and totals', async () => {
    const r = await accountant.post('/fees/structures', {
      academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'Annual fees', lateFeePaise: rupees(100), lateFeeGraceDays: 5,
      installments: [
        { name: 'Term 2', dueDate: todayIst(30), lines: [{ feeHeadId: tuition, amountPaise: rupees(10_000) }] },
        { name: 'Term 1', dueDate: todayIst(-10), lines: [{ feeHeadId: tuition, amountPaise: rupees(10_000) }, { feeHeadId: lab, amountPaise: rupees(500) }] },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    structureId = r.body.id;
    assert.deepEqual(r.body.installments.map((i: any) => [i.name, i.totalPaise]), [['Term 1', rupees(10_500)], ['Term 2', rupees(10_000)]], 'sorted by due date');
    assert.equal(r.body.totalPaise, rupees(20_500));
    assert.equal((await accountant.post('/fees/structures', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'Annual fees', installments: [{ name: 'T', dueDate: today, lines: [{ feeHeadId: tuition, amountPaise: 1 }] }] })).status, 409);
    const list = (await accountant.get('/fees/structures')).body;
    assert.ok(list.some((x: any) => x.id === structureId && x.invoiceCount === 0));
  });

  it('a structure without invoices can be replaced', async () => {
    const tmp = await accountant.post('/fees/structures', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: `Temp ${stamp}`, installments: [{ name: 'Once', dueDate: today, lines: [{ feeHeadId: lab, amountPaise: rupees(50) }] }] });
    const put = await accountant.put(`/fees/structures/${tmp.body.id}`, { name: `Temp ${stamp}`, installments: [{ name: 'Once', dueDate: today, lines: [{ feeHeadId: lab, amountPaise: rupees(75) }] }] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.totalPaise, rupees(75));
    assert.equal((await accountant.req('DELETE', `/api/v1/fees/structures/${tmp.body.id}`)).status, 204);
  });
});

describe('invoices and concessions', () => {
  it('a concession granted before billing is applied when invoices are raised', async () => {
    const c = await accountant.post('/fees/concessions', { studentId: cls.students[0].id, feeHeadId: tuition, type: 'PERCENT', value: 50, reason: 'Merit scholarship' });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal((await accountant.post('/fees/concessions', { studentId: cls.students[0].id, type: 'PERCENT', value: 150, reason: 'Too much' })).status, 400);
    assert.equal((await cls.teacher.post('/fees/concessions', { studentId: cls.students[0].id, type: 'PERCENT', value: 10, reason: 'Nope' })).status, 403);

    const g = await accountant.post(`/fees/structures/${structureId}/generate`);
    assert.equal(g.status, 201, JSON.stringify(g.body));
    assert.deepEqual([g.body.created, g.body.students], [6, 3]);
    assert.equal((await accountant.post(`/fees/structures/${structureId}/generate`)).body.created, 0, 'running it again raises nothing new');

    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    assert.equal(t1.title, 'Annual fees · Term 1');
    assert.deepEqual([t1.grossPaise, t1.discountPaise, t1.netPaise], [rupees(10_500), rupees(5_000), rupees(5_500)]);
    assert.equal((await accountant.put(`/fees/structures/${structureId}`, { name: 'Changed', installments: [{ name: 'T', dueDate: today, lines: [{ feeHeadId: lab, amountPaise: 1 }] }] })).status, 409);
    assert.equal((await accountant.req('DELETE', `/api/v1/fees/structures/${structureId}`)).status, 409);
  });

  it('granting or revoking a concession re-prices unpaid invoices', async () => {
    const st = cls.students[1].id;
    const c = await accountant.post('/fees/concessions', { studentId: st, type: 'AMOUNT', value: rupees(200), reason: 'Sibling' });
    assert.equal(c.body.repricedInvoices, 2);
    let [t1, t2] = await invoicesOf(accountant, st);
    assert.equal(t1.netPaise, rupees(10_300));
    assert.equal(t2.netPaise, rupees(9_800));
    const detail = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.equal(detail.lines.reduce((n: number, l: any) => n + l.discountPaise, 0), rupees(200));
    const rev = await accountant.req('DELETE', `/api/v1/fees/concessions/${c.body.id}`);
    assert.equal(rev.status, 200);
    [t1, t2] = await invoicesOf(accountant, st);
    assert.deepEqual([t1.netPaise, t2.netPaise], [rupees(10_500), rupees(10_000)]);
    assert.equal((await accountant.req('DELETE', `/api/v1/fees/concessions/${c.body.id}`)).status, 404);
  });

  it('adds the late fee once an installment is past its grace period', async () => {
    const [t1, t2] = await invoicesOf(accountant, cls.students[1].id);
    assert.equal(t1.overdue, true);
    assert.equal(t1.daysOverdue, 10);
    assert.equal(t1.lateFeePaise, rupees(100), '10 days late with 5 days grace');
    assert.equal(t1.balancePaise, rupees(10_600));
    assert.deepEqual([t2.overdue, t2.lateFeePaise, t2.balancePaise], [false, 0, rupees(10_000)]);
    const overdue = (await accountant.get('/fees/invoices?overdue=true')).body;
    assert.equal(overdue.total, 3);
  });

  it('parents see only their own children\'s invoices; teachers and students see none', async () => {
    const p0 = cls.students[0].parent;
    const mine = (await p0.get('/fees/invoices')).body;
    assert.equal(mine.total, 2);
    assert.ok(mine.items.every((i: any) => i.student.id === cls.students[0].id));
    const other = (await invoicesOf(accountant, cls.students[1].id))[0];
    assert.equal((await p0.get(`/fees/invoices/${other.id}`)).status, 404);
    assert.equal((await p0.get(`/fees/students/${cls.students[1].id}`)).status, 404);
    assert.equal((await p0.get(`/fees/invoices?studentId=${cls.students[1].id}`)).body.total, 0);
    assert.equal((await cls.teacher.get('/fees/invoices')).status, 403);
    const kidEmail = `kid.${stamp}@${school.code.toLowerCase()}.test`;
    const acct = await school.admin.post(`/students/${cls.students[0].id}/account`, { email: kidEmail });
    const kid = await loginAs(s.base, school.code, kidEmail, acct.body.temporaryPassword);
    assert.equal((await kid.get('/fees/invoices')).status, 403);
    // Another school's office cannot reach these invoices at all.
    const green = await loginAs(s.base, 'GREENWOOD', 'accounts@greenwood.demo');
    assert.equal((await green.get(`/fees/invoices/${other.id}`)).status, 404);
    assert.equal((await green.post(`/fees/invoices/${other.id}/payments`, { amountPaise: 100, method: 'CASH' })).status, 404);
  });

  it('a student\'s fee account adds up', async () => {
    const acct = (await cls.students[0].parent.get(`/fees/students/${cls.students[0].id}`)).body;
    assert.equal(acct.totals.billedPaise, rupees(5_500 + 5_000));
    assert.equal(acct.totals.discountPaise, rupees(10_000));
    assert.equal(acct.totals.lateFeePaise, rupees(100));
    assert.equal(acct.totals.duePaise, rupees(10_600));
    assert.equal(acct.totals.overduePaise, rupees(5_600));
    assert.equal(acct.nextDue.title, 'Annual fees · Term 1');
    assert.equal(acct.concessions.length, 1);
    assert.equal(acct.canPayOnline, true);
  });
});

describe('counter payments', () => {
  it('checks the amount, method details and date', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    const url = `/fees/invoices/${t1.id}/payments`;
    assert.equal((await accountant.post(url, { amountPaise: rupees(5_600) + 1, method: 'CASH' })).status, 400, 'more than is due');
    assert.equal((await accountant.post(url, { amountPaise: rupees(10), method: 'CHEQUE' })).status, 400, 'cheques need a number');
    assert.equal((await accountant.post(url, { amountPaise: rupees(10), method: 'CASH', paidOn: todayIst(1) })).status, 400);
    assert.equal((await accountant.post(url, { amountPaise: rupees(10), method: 'ONLINE' })).status, 400, 'online payments come only from the gateway');
    assert.equal((await cls.students[0].parent.post(url, { amountPaise: rupees(10), method: 'CASH' })).status, 403);
    assert.equal((await cls.teacher.post(url, { amountPaise: rupees(10), method: 'CASH' })).status, 403);
  });

  it('part and full payments issue numbered receipts and lock in the late fee', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    const a = await accountant.post(`/fees/invoices/${t1.id}/payments`, { amountPaise: rupees(3_000), method: 'CASH' });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.match(a.body.receiptNumber, /^RCPT\/Year\d{4}\/000001$/);
    let inv = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.deepEqual([inv.status, inv.paidPaise, inv.lateFeeChargedPaise, inv.balancePaise], ['PARTIAL', rupees(3_000), rupees(100), rupees(2_600)]);
    const b = await accountant.post(`/fees/invoices/${t1.id}/payments`, { amountPaise: rupees(2_600), method: 'CHEQUE', reference: 'CHQ 004512' });
    assert.equal(b.status, 201);
    assert.match(b.body.receiptNumber, /000002$/);
    inv = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.deepEqual([inv.status, inv.balancePaise, inv.payments.length], ['PAID', 0, 2]);
    assert.equal((await accountant.post(`/fees/invoices/${t1.id}/payments`, { amountPaise: 100, method: 'CASH' })).status, 409, 'nothing left to pay');
  });

  it('two clerks taking the same balance at once: only one succeeds', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[2].id);
    const results = await Promise.all([1, 2].map(() => accountant.post(`/fees/invoices/${t1.id}/payments`, { amountPaise: t1.balancePaise, method: 'CASH' })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const inv = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.equal(inv.paidPaise, t1.balancePaise);
  });

  it('the office can waive a late fee', async () => {
    const [, t2] = await invoicesOf(accountant, cls.students[0].id);
    const st1 = (await invoicesOf(accountant, cls.students[1].id))[0];
    assert.equal((await cls.students[1].parent.post(`/fees/invoices/${st1.id}/waive-late-fee`)).status, 403);
    const w = await school.admin.post(`/fees/invoices/${st1.id}/waive-late-fee`);
    assert.equal(w.status, 201, JSON.stringify(w.body));
    assert.deepEqual([w.body.lateFeePaise, w.body.balancePaise], [0, rupees(10_500)]);
    assert.equal((await school.admin.post(`/fees/invoices/${st1.id}/waive-late-fee`)).status, 409);
    assert.equal(t2.lateFeePaise, 0);
  });

  it('a late fee that was already paid cannot be waived (it would need a refund)', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    assert.ok(t1.lateFeeChargedPaise > 0);
    const r = await school.admin.post(`/fees/invoices/${t1.id}/waive-late-fee`);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.message, /Refund/);
    const after = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.deepEqual([after.status, after.balancePaise, after.lateFeeWaived], ['PAID', 0, false]);
  });
});

describe('online payments (Razorpay test mode)', () => {

  it('reports that online payment is on, in test mode', async () => {
    const r = (await cls.students[1].parent.get('/fees/online-payments')).body;
    assert.deepEqual([r.enabled, r.testMode, r.webhooks], [true, true, true]);
  });

  it('checkout creates a gateway order for the exact balance', async () => {
    const [t1] = await invoicesOf(cls.students[1].parent, cls.students[1].id);
    const before = calls.length;
    const r = await cls.students[1].parent.post(`/fees/invoices/${t1.id}/checkout`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    order = { ...r.body, invoiceId: t1.id };
    assert.equal(r.body.keyId, KEY_ID);
    assert.equal(r.body.amountPaise, rupees(10_500), 'balance after the waived late fee');
    assert.equal(r.body.currency, 'INR');
    const call = calls[before];
    assert.equal(call.path, '/v1/orders');
    assert.equal(call.body.amount, rupees(10_500));
    assert.equal(call.body.notes.invoiceId, t1.id);
    assert.ok(call.body.receipt.length <= 40);
    assert.equal((await cls.students[0].parent.post(`/fees/invoices/${t1.id}/checkout`)).status, 404, 'not your child');
    assert.equal((await accountant.post(`/fees/invoices/${t1.id}/checkout`)).status, 403, 'the office records payments instead');
  });

  it('refuses a forged signature', async () => {
    const r = await cls.students[1].parent.post('/fees/payments/verify', { razorpayOrderId: order.orderId, razorpayPaymentId: `pay_${RUN}Forged000001`, razorpaySignature: sign('wrong-secret', `${order.orderId}|pay_${RUN}Forged000001`) });
    assert.equal(r.status, 400);
    const inv = (await cls.students[1].parent.get(`/fees/invoices/${order.invoiceId}`)).body;
    assert.equal(inv.status, 'DUE');
  });

  it('a verified payment issues a receipt once, however many times it is confirmed', async () => {
    const paymentId = `pay_${RUN}Stub00000001`;
    const body = { razorpayOrderId: order.orderId, razorpayPaymentId: paymentId, razorpaySignature: sign(KEY_SECRET, `${order.orderId}|${paymentId}`) };
    assert.equal((await cls.students[0].parent.post('/fees/payments/verify', body)).status, 404, 'another parent cannot claim it');
    const r = await cls.students[1].parent.post('/fees/payments/verify', body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.alreadyRecorded, false);
    assert.equal(r.body.payment.method, 'ONLINE');
    assert.equal(r.body.payment.status, 'SUCCESS');
    assert.match(r.body.payment.receiptNumber, /^RCPT\//);
    const again = await cls.students[1].parent.post('/fees/payments/verify', body);
    assert.equal(again.body.alreadyRecorded, true);
    assert.equal(again.body.payment.receiptNumber, r.body.payment.receiptNumber);
    const hook = await webhook(capturedEvent(order.orderId, paymentId, order.amountPaise));
    assert.deepEqual([hook.status, hook.body.alreadyRecorded], [200, true]);
    const inv = (await cls.students[1].parent.get(`/fees/invoices/${order.invoiceId}`)).body;
    assert.deepEqual([inv.status, inv.paidPaise, inv.payments.length], ['PAID', rupees(10_500), 1]);
    order.paymentRow = r.body.payment;
  });

  it('the webhook alone completes a payment when the browser never returns', async () => {
    const [, t2] = await invoicesOf(cls.students[1].parent, cls.students[1].id);
    const co = (await cls.students[1].parent.post(`/fees/invoices/${t2.id}/checkout`)).body;
    assert.equal((await webhook(capturedEvent(co.orderId, `pay_${RUN}Stub00000002`, co.amountPaise), 'forged-secret')).status, 401);
    const hook = await webhook(capturedEvent(co.orderId, `pay_${RUN}Stub00000002`, co.amountPaise));
    assert.deepEqual([hook.status, hook.body.alreadyRecorded], [200, false]);
    const inv = (await cls.students[1].parent.get(`/fees/invoices/${t2.id}`)).body;
    assert.equal(inv.status, 'PAID');
    assert.equal(inv.payments[0].collectedBy.userType, 'GUARDIAN', 'credited to the parent who started it');
    assert.equal((await webhook(capturedEvent('order_UnknownOrder1', `pay_${RUN}X000000001`, 100))).body.ignored, 'unknown order');
    assert.equal((await webhook({ event: 'refund.processed', payload: {} })).body.ignored, 'refund.processed');
  });

  it('a failed payment leaves the invoice due, and a later success still counts', async () => {
    const [, t2] = await invoicesOf(cls.students[0].parent, cls.students[0].id);
    const co = (await cls.students[0].parent.post(`/fees/invoices/${t2.id}/checkout`)).body;
    assert.equal(co.amountPaise, rupees(5_000));
    const failed = await webhook({ event: 'payment.failed', payload: { payment: { entity: { id: `pay_${RUN}Fail00000001`, order_id: co.orderId, amount: co.amountPaise, status: 'failed' } } } });
    assert.equal(failed.status, 200);
    assert.equal((await cls.students[0].parent.get(`/fees/invoices/${t2.id}`)).body.status, 'DUE');
    const ok = await cls.students[0].parent.post('/fees/payments/verify', { razorpayOrderId: co.orderId, razorpayPaymentId: `pay_${RUN}Retry0000001`, razorpaySignature: sign(KEY_SECRET, `${co.orderId}|pay_${RUN}Retry0000001`) });
    assert.equal(ok.status, 200);
    assert.equal((await cls.students[0].parent.get(`/fees/invoices/${t2.id}`)).body.status, 'PAID');
  });

  it('nothing to pay, or the gateway down: no order and no payment row', async () => {
    assert.equal((await cls.students[1].parent.post(`/fees/invoices/${order.invoiceId}/checkout`)).status, 409);
    const [, t2] = await invoicesOf(accountant, cls.students[2].id);
    stubMode = 'down';
    try {
      const r = await cls.students[2].parent.post(`/fees/invoices/${t2.id}/checkout`);
      assert.equal(r.status, 502);
    } finally { stubMode = 'ok'; }
    const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
    const rows = await s.app.get(TenantDb).runFor(school.id, (tx) => tx.feePayment.count({ where: { invoiceId: t2.id } }));
    assert.equal(rows, 0);
  });
});

describe('receipts, refunds and cancellations', () => {
  it('a family reads its own receipt, with the school and the invoice lines', async () => {
    const r = await cls.students[1].parent.get(`/fees/payments/${order.paymentRow.id}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.school.name, `Test School ${school.code}`);
    assert.equal(r.body.student.section, 'Class 5 A');
    assert.equal(r.body.invoice.lines.length, 2);
    assert.equal((await cls.students[0].parent.get(`/fees/payments/${order.paymentRow.id}`)).status, 404);
  });

  it('an online refund goes through the gateway and reopens the invoice', async () => {
    const id = order.paymentRow.id;
    assert.equal((await accountant.post(`/fees/payments/${id}/refund`, { reason: 'x' })).status, 400, 'a reason is required');
    const before = calls.length;
    const r = await school.admin.post(`/fees/payments/${id}/refund`, { reason: 'Paid twice by mistake' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'REFUNDED');
    assert.equal(calls[before].path, `/v1/payments/pay_${RUN}Stub00000001/refund`);
    assert.equal(calls[before].body.amount, rupees(10_500));
    const inv = (await accountant.get(`/fees/invoices/${r.body.invoiceId}`)).body;
    assert.deepEqual([inv.status, inv.paidPaise, inv.balancePaise], ['DUE', 0, rupees(10_500)]);
    assert.equal((await school.admin.post(`/fees/payments/${id}/refund`, { reason: 'Again please' })).status, 409);
  });

  it('a counter refund needs no gateway', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    const pays = (await accountant.get(`/fees/invoices/${t1.id}`)).body.payments;
    const before = calls.length;
    const r = await school.admin.post(`/fees/payments/${pays[1].id}/refund`, { reason: 'Cheque bounced' });
    assert.equal(r.status, 201);
    assert.equal(calls.length, before);
    const inv = (await accountant.get(`/fees/invoices/${t1.id}`)).body;
    assert.deepEqual([inv.status, inv.balancePaise], ['PARTIAL', rupees(2_600)], 'the locked-in late fee is still owed');
  });

  it('cancels only invoices with no money on them', async () => {
    const [t1] = await invoicesOf(accountant, cls.students[0].id);
    assert.equal((await school.admin.post(`/fees/invoices/${t1.id}/cancel`, { reason: 'Left school' })).status, 409);
    const [, t2] = await invoicesOf(accountant, cls.students[2].id);
    const c = await school.admin.post(`/fees/invoices/${t2.id}/cancel`, { reason: 'Raised in error' });
    assert.equal(c.status, 201);
    assert.deepEqual([c.body.status, c.body.balancePaise], ['CANCELLED', 0]);
    assert.equal((await accountant.post(`/fees/structures/${structureId}/generate`)).body.created, 0, 'a cancelled invoice is not raised again');
    assert.equal((await cls.students[2].parent.post(`/fees/invoices/${t2.id}/checkout`)).status, 409);
  });
});

describe('collections and reports', () => {
  it('the collections register lists receipts and totals them', async () => {
    const r = await accountant.get(`/fees/payments?from=${today}&to=${today}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const success = r.body.items.filter((p: any) => p.status === 'SUCCESS');
    assert.equal(r.body.collectedPaise, success.reduce((n: number, p: any) => n + p.amountPaise, 0));
    const numbers = r.body.items.map((p: any) => Number(p.receiptNumber.slice(-6))).sort((x: number, y: number) => x - y);
    assert.deepEqual(numbers, numbers.map((_: number, i: number) => i + 1), 'receipt numbers run without gaps or repeats');
    assert.equal((await accountant.get('/fees/payments?method=ONLINE')).body.items.every((p: any) => p.method === 'ONLINE'), true);
    assert.equal((await cls.students[0].parent.get('/fees/payments')).status, 403);
  });

  it('the summary reconciles billed, collected and outstanding', async () => {
    const r = (await accountant.get('/fees/reports/summary')).body;
    const all = (await accountant.get('/fees/invoices?pageSize=100')).body.items.filter((i: any) => i.status !== 'CANCELLED');
    const sum = (f: (i: any) => number) => all.reduce((n: number, i: any) => n + f(i), 0);
    assert.equal(r.totals.invoices, 5);
    assert.equal(r.totals.billedPaise, sum((i) => i.netPaise));
    assert.equal(r.totals.outstandingPaise, sum((i) => i.balancePaise));
    assert.equal(r.totals.collectedPaise, sum((i) => i.paidPaise));
    assert.equal(r.byGrade[0].students, 3);
    assert.ok(r.topOverdue.some((x: any) => x.student.id === cls.students[1].id));
    assert.equal(r.byMethod.find((m: any) => m.method === 'ONLINE').amountPaise, rupees(10_000 + 5_000), 'two online payments remain after the refund');
    assert.equal((await cls.teacher.get('/fees/reports/summary')).status, 403);
    assert.equal((await cls.students[0].parent.get('/fees/reports/summary')).status, 403);
  });

  it('dashboards show fees to the family and the office', async () => {
    const d = (await cls.students[1].parent.get(`/portal/students/${cls.students[1].id}/dashboard`)).body;
    assert.equal(d.fees.duePaise, rupees(10_500));
    assert.equal(d.fees.overduePaise, rupees(10_500));
    assert.equal(d.fees.nextDue.overdue, true);
    const teacherView = (await cls.teacher.get(`/portal/students/${cls.students[1].id}/dashboard`)).body;
    assert.equal(teacherView.fees, null, 'teachers do not see fees');
    const m = (await school.admin.get('/portal/management/summary')).body;
    assert.ok(m.fees.overduePaise >= rupees(10_500));
    assert.ok(m.fees.collected30DaysPaise > 0);
  });
});
