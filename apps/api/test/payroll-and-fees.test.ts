import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { buildClass, loginAs, provisionSchool, startServer, todayIst, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';
import { computePay, lossOfPay, monthLabel, monthRange, workingDates } from '../src/modules/payroll/payroll-math.js';

/**
 * Phase 7: payroll on staff attendance and leave, transport fees in the fee
 * desk, and library fines collected as fee invoices (students) or payroll
 * deductions (staff). Workflows run in a freshly provisioned school.
 */
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type Built = Awaited<ReturnType<typeof buildClass>>;

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const plus = (date: string, days: number) => new Date(d(date).getTime() + days * 86_400_000).toISOString().slice(0, 10);

// ═══════════════════════════════ Pure rules ═══════════════════════════════
describe('payroll arithmetic', () => {
  it('counts working days from the school week', () => {
    assert.deepEqual(monthRange('2026-02'), { start: d('2026-02-01'), end: d('2026-02-28') });
    assert.equal(workingDates('2026-11', [1, 2, 3, 4, 5, 6]).length, 25); // November 2026 has 5 Sundays
    assert.equal(workingDates('2026-11', [1, 2, 3, 4, 5]).length, 21);
    assert.equal(monthLabel('2026-12'), 'December 2026');
  });

  it('loses at most one day per working day, for the largest reason', () => {
    const dates = workingDates('2026-11', [1, 2, 3, 4, 5, 6]);
    const lop = lossOfPay({
      workingDates: dates,
      joiningDate: d('2026-11-04'), // 2 and 3 Nov are before joining (1 Nov is a Sunday)
      attendance: [
        { date: d('2026-11-05'), status: 'ABSENT' },
        { date: d('2026-11-06'), status: 'HALF_DAY' },
        { date: d('2026-11-07'), status: 'ON_LEAVE' }, // paid leave: no loss
        { date: d('2026-11-10'), status: 'HALF_DAY' }, // also unpaid leave below: counts once, as a full day
        { date: d('2026-11-08'), status: 'ABSENT' }, // a Sunday: not a working day
      ],
      unpaidLeave: [{ fromDate: d('2026-11-10'), toDate: d('2026-11-11'), halfDay: false }, { fromDate: d('2026-11-13'), toDate: d('2026-11-13'), halfDay: true }],
    });
    assert.equal(lop.workingDays, 25);
    assert.deepEqual(lop.detail, { beforeJoining: 2, absent: 1, halfDays: 0.5, unpaidLeave: 2.5 });
    assert.equal(lop.lopDays, 6);
    assert.equal(lop.paidDays, 19);
  });

  it('prorates basic and fixed earnings, takes percentages of earned basic, and never pays below zero', () => {
    const lines = [
      { kind: 'EARNING' as const, name: 'HRA', amountPaise: 1_000_000, percentOfBasic: null },
      { kind: 'DEDUCTION' as const, name: 'PF', amountPaise: null, percentOfBasic: 12 },
      { kind: 'DEDUCTION' as const, name: 'Professional tax', amountPaise: 20_000, percentOfBasic: null },
    ];
    const full = computePay({ basicPaise: 3_000_000, lines, workingDays: 25, paidDays: 25 });
    assert.equal(full.grossPaise, 4_000_000);
    assert.equal(full.deductionsPaise, 360_000 + 20_000);
    assert.equal(full.netPaise, 3_620_000);
    const part = computePay({ basicPaise: 3_000_000, lines, workingDays: 25, paidDays: 20, extra: [{ kind: 'EARNING', name: 'Bonus', amountPaise: 50_000, manual: true }] });
    assert.deepEqual(part.lines.map((l) => [l.name, l.amountPaise]), [['Basic', 2_400_000], ['HRA', 800_000], ['PF', 288_000], ['Professional tax', 20_000], ['Bonus', 50_000]]);
    assert.equal(part.netPaise, 2_400_000 + 800_000 + 50_000 - 288_000 - 20_000);
    const none = computePay({ basicPaise: 3_000_000, lines, workingDays: 25, paidDays: 0, extra: [{ kind: 'DEDUCTION', name: 'Library fines', amountPaise: 5_000 }] });
    assert.equal(none.grossPaise, 0);
    assert.equal(none.netPaise, 0);
    assert.equal(none.deductionsPaise, 0);
  });
});

// ═══════════════════════════════ Workflows ═══════════════════════════════
let s: TestServer;
let school: FreshSchool;
let cls: Built;
let runFor: <T>(schoolId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
let ids: { greenwood: string; stmarys: string };

before(async () => {
  s = await startServer();
  const { PrismaService } = await import('../src/prisma/prisma.service.js');
  const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
  const prisma = s.app.get(PrismaService);
  const db = s.app.get(TenantDb);
  runFor = (schoolId, fn) => db.runFor(schoolId, fn);
  ids = {
    greenwood: (await prisma.school.findUniqueOrThrow({ where: { code: 'GREENWOOD' } })).id,
    stmarys: (await prisma.school.findUniqueOrThrow({ where: { code: 'STMARYS' } })).id,
  };
  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 2 });
});
after(async () => { await s.app.close(); });

describe('phase 7 database rules', () => {
  it('the new tables return nothing without a tenant and refuse rows for another school', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    for (const n of [await prisma.staffSalary.count(), await prisma.payrollRun.count(), await prisma.payslip.count(), await prisma.transportFeeTerm.count(), await prisma.staffSalaryLine.count()]) assert.equal(n, 0);
    await assert.rejects(runFor(ids.greenwood, (tx) => tx.transportFeeTerm.create({ data: { schoolId: ids.stmarys, academicYearId: '00000000-0000-4000-8000-000000000000', name: 'X', dueDate: new Date() } })));
  });

  it('the migration grants existing schools the same payroll permissions as new schools get', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261217090000_payroll_and_fees/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => g.permission.startsWith('payroll:')).map((g) => `${r.key} ${g.permission} ${g.scope}`)));
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
  });

  it('seeded schools got the permissions: the accountant runs payroll, a teacher only sees their own', async () => {
    const accountant = await loginAs(s.base, 'GREENWOOD', 'accounts@greenwood.demo');
    assert.equal((await accountant.get('/payroll/runs')).status, 200);
    const teacher = await loginAs(s.base, 'GREENWOOD', 'teacher@greenwood.demo');
    assert.equal((await teacher.get('/payroll/runs')).status, 403);
    assert.equal((await teacher.get('/payroll/payslips/mine')).status, 200);
    const parent = await loginAs(s.base, 'GREENWOOD', 'parent@greenwood.demo');
    assert.equal((await parent.get('/payroll/payslips/mine')).status, 403);
  });
});

describe('payroll', () => {
  const month = todayIst().slice(0, 7);
  let runId: string;
  let slipId: string;
  let loanId: string;
  const SALARY = {
    basicPaise: 3_000_000, effectiveFrom: `${month}-01`, bankName: 'State Bank of India', bankAccount: '123456789012', ifsc: 'SBIN0001234', pan: 'ABCDE1234F',
    lines: [
      { kind: 'EARNING', name: 'House rent allowance', amountPaise: 1_000_000 },
      { kind: 'DEDUCTION', name: 'Provident fund', percentOfBasic: 12 },
      { kind: 'DEDUCTION', name: 'Professional tax', amountPaise: 20_000 },
    ],
  };

  it('sets a salary; validates lines; staff read only their own and never set their own', async () => {
    const r = await school.admin.put(`/payroll/salaries/${cls.teacherStaffId}`, SALARY);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.lines.length, 3);
    assert.equal(r.body.lines[1].percentOfBasic, 12);
    const bad = await school.admin.put(`/payroll/salaries/${cls.teacherStaffId}`, { ...SALARY, lines: [{ kind: 'EARNING', name: 'Both', amountPaise: 100, percentOfBasic: 5 }] });
    assert.equal(bad.status, 400);
    assert.equal((await school.admin.put(`/payroll/salaries/${cls.teacherStaffId}`, { ...SALARY, ifsc: 'bad' })).status, 400);
    const list = (await school.admin.get('/payroll/salaries')).body;
    const row = list.find((x: any) => x.staffId === cls.teacherStaffId);
    assert.equal(row.salary.monthly.netPaise, 3_000_000 + 1_000_000 - 360_000 - 20_000);

    assert.equal((await cls.teacher.get(`/payroll/salaries/${cls.teacherStaffId}`)).status, 200);
    assert.equal((await cls.teacher.get('/payroll/salaries')).status, 403);
    assert.equal((await cls.teacher.put(`/payroll/salaries/${cls.teacherStaffId}`, SALARY)).status, 403);
    assert.equal((await cls.students[0].parent.get(`/payroll/salaries/${cls.teacherStaffId}`)).status, 403);

    // The HR manager may run payroll but not set their own pay.
    const hr = await loginAs(s.base, 'GREENWOOD', 'hr@greenwood.demo');
    const hrStaffId = await runFor(ids.greenwood, async (tx) => (await tx.staffProfile.findFirstOrThrow({ where: { user: { email: 'hr@greenwood.demo' } } })).id);
    assert.equal((await hr.put(`/payroll/salaries/${hrStaffId}`, SALARY)).status, 403);
  });

  it('a draft run takes loss of pay from absences, half days and unpaid leave, and staff library fines', async () => {
    const dates = workingDates(month, [1, 2, 3, 4, 5, 6]).map((x) => x.toISOString().slice(0, 10));
    const adminUserId = await runFor(school.id, async (tx) => (await tx.user.findFirstOrThrow({ where: { email: school.adminEmail } })).id);
    await runFor(school.id, async (tx) => {
      await tx.staffAttendance.createMany({
        data: [
          { schoolId: school.id, staffId: cls.teacherStaffId, date: d(dates[0]), status: 'ABSENT', markedById: adminUserId },
          { schoolId: school.id, staffId: cls.teacherStaffId, date: d(dates[1]), status: 'HALF_DAY', markedById: adminUserId },
        ],
      });
      const lop = await tx.staffLeaveType.create({ data: { schoolId: school.id, code: 'LWP', name: 'Leave without pay', isPaid: false } });
      await tx.staffLeaveRequest.create({ data: { schoolId: school.id, staffId: cls.teacherStaffId, leaveTypeId: lop.id, fromDate: d(dates[2]), toDate: d(dates[2]), days: 1, reason: 'Unpaid', status: 'APPROVED' } });
    });
    // A staff member's late book: the fine is deducted from pay, not billed at the fee desk.
    await school.admin.post('/library/books', { title: 'Payroll Fine Book', copies: 1 });
    const issue = await school.admin.post('/library/loans', { accessionNumber: 'A00001', staffId: cls.teacherStaffId });
    assert.equal(issue.status, 201, JSON.stringify(issue.body));
    loanId = issue.body.id;
    await runFor(school.id, (tx) => tx.libraryLoan.update({ where: { id: loanId }, data: { dueOn: d(todayIst(-3)), issuedOn: d(todayIst(-20)) } }));
    const back = await school.admin.post(`/library/loans/${loanId}/return`, {});
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.equal(back.body.fineDuePaise, 600);
    assert.equal(back.body.feeInvoice, null);
    assert.equal(back.body.payrollDeduction, true);

    assert.equal((await school.admin.post('/payroll/runs', { month: plus(`${month}-01`, 40).slice(0, 7) })).status, 400, 'a future month');
    const r = await school.admin.post('/payroll/runs', { month });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    runId = r.body.id;
    assert.equal(r.body.status, 'DRAFT');
    assert.equal(r.body.workingDays, dates.length);
    const slip = r.body.payslips.find((p: any) => p.staff.id === cls.teacherStaffId);
    slipId = slip.id;
    assert.equal(slip.lopDays, 2.5);
    assert.equal(slip.paidDays, dates.length - 2.5);
    assert.deepEqual(slip.lopDetail, { absent: 1, halfDays: 0.5, unpaidLeave: 1, beforeJoining: 0 });
    const expected = computePay({
      basicPaise: SALARY.basicPaise, workingDays: dates.length, paidDays: dates.length - 2.5,
      lines: SALARY.lines.map((l: any) => ({ kind: l.kind, name: l.name, amountPaise: l.amountPaise ?? null, percentOfBasic: l.percentOfBasic ?? null })),
      extra: [{ kind: 'DEDUCTION', name: 'Library fines', amountPaise: 600 }],
    });
    assert.equal(slip.netPaise, expected.netPaise);
    assert.ok(slip.lines.some((l: any) => l.name === 'Library fines' && l.amountPaise === 600));
    assert.equal((await school.admin.post('/payroll/runs', { month })).status, 409, 'one run per month');
    assert.ok(r.body.withoutSalary.length === 0 || r.body.withoutSalary.every((m: any) => m.staffId !== cls.teacherStaffId));
  });

  it('drafts stay private to payroll staff; adjustments survive a recalculation', async () => {
    assert.equal((await cls.teacher.get(`/payroll/payslips/${slipId}`)).status, 404);
    assert.deepEqual((await cls.teacher.get('/payroll/payslips/mine')).body, []);
    assert.equal((await school.admin.get(`/payroll/runs/${runId}/bank-file`)).status, 409);
    const before = (await school.admin.get(`/payroll/runs/${runId}`)).body.payslips.find((p: any) => p.id === slipId);
    const adj = await school.admin.patch(`/payroll/payslips/${slipId}`, { adjustments: [{ kind: 'EARNING', name: 'Exam duty allowance', amountPaise: 150_000 }], note: 'Board exam duty' });
    assert.equal(adj.status, 200, JSON.stringify(adj.body));
    assert.equal(adj.body.netPaise, before.netPaise + 150_000);
    assert.equal(adj.body.note, 'Board exam duty');
    const re = await school.admin.post(`/payroll/runs/${runId}/recalculate`);
    assert.equal(re.status, 200);
    assert.equal(re.body.payslips.find((p: any) => p.id === slipId).netPaise, before.netPaise + 150_000);
    assert.equal(re.body.netPaise, re.body.payslips.reduce((n: number, p: any) => n + p.netPaise, 0));
  });

  it('finalising locks the run, tells staff, settles the library fine; then it can be paid and exported', async () => {
    const f = await school.admin.post(`/payroll/runs/${runId}/finalise`);
    assert.equal(f.status, 200, JSON.stringify(f.body));
    assert.equal(f.body.status, 'FINALISED');
    const loan = await runFor(school.id, (tx) => tx.libraryLoan.findUniqueOrThrow({ where: { id: loanId } }));
    assert.equal(loan.payslipId, slipId);
    assert.equal((await school.admin.patch(`/payroll/payslips/${slipId}`, { adjustments: [] })).status, 409);
    assert.equal((await school.admin.post(`/payroll/runs/${runId}/recalculate`)).status, 409);
    assert.equal((await school.admin.delete(`/payroll/runs/${runId}`)).status, 409);

    const mine = (await cls.teacher.get('/payroll/payslips/mine')).body;
    assert.equal(mine.length, 1);
    const detail = (await cls.teacher.get(`/payroll/payslips/${slipId}`)).body;
    assert.equal(detail.bank.account, '••••9012');
    assert.match(detail.school.name, /Test School/);
    const inbox = (await cls.teacher.get('/notifications?category=PAYROLL')).body;
    assert.ok(inbox.items.some((n: any) => n.link === `/payroll/payslips/${slipId}` && n.title.includes(monthLabel(month))), JSON.stringify(inbox.items));

    const csv = await school.admin.get(`/payroll/runs/${runId}/bank-file`);
    assert.equal(csv.status, 200);
    assert.match(csv.body, /^Employee code,Name,Account number,IFSC,Amount,Narration\n/);
    assert.match(csv.body, new RegExp(`123456789012,SBIN0001234,${(detail.netPaise / 100).toFixed(2)},Salary ${month}`));
    assert.equal((await cls.teacher.get(`/payroll/runs/${runId}/bank-file`)).status, 403);

    const paid = await school.admin.post(`/payroll/runs/${runId}/pay`, { reference: 'NEFT-BATCH-1' });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.status, 'PAID');
    assert.equal((await school.admin.post(`/payroll/runs/${runId}/pay`, {})).status, 409);
  });

  it('a draft for an earlier month can be deleted, and settled fines are never deducted twice', async () => {
    const prev = plus(`${month}-01`, -1).slice(0, 7);
    const r = await school.admin.post('/payroll/runs', { month: prev });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const slip = r.body.payslips.find((p: any) => p.staff.id === cls.teacherStaffId);
    assert.ok(!slip.lines.some((l: any) => l.name === 'Library fines'));
    assert.equal((await school.admin.delete(`/payroll/runs/${r.body.id}`)).status, 204);
    assert.equal((await school.admin.get(`/payroll/runs/${r.body.id}`)).status, 404);
  });

  it('another school cannot see this school\'s payroll', async () => {
    const other = await loginAs(s.base, 'GREENWOOD', 'admin@greenwood.demo');
    assert.equal((await other.get(`/payroll/runs/${runId}`)).status, 404);
    assert.equal((await other.get(`/payroll/payslips/${slipId}`)).status, 404);
  });
});

describe('transport fees', () => {
  let routeId: string;
  let termId: string;
  let stops: any[];

  it('routes and stops carry a fee per term', async () => {
    const v = await school.admin.post('/transport/vehicles', { registrationNumber: `KA09F${uniqueStamp().slice(-4)}`, capacity: 20 });
    assert.equal(v.status, 201, JSON.stringify(v.body));
    const r = await school.admin.post('/transport/routes', {
      code: 'R1', name: 'Route 1', vehicleId: v.body.id, termFeePaise: 600_000,
      stops: [{ name: 'Near stop', pickupTime: '07:30' }, { name: 'Far stop', pickupTime: '07:10', termFeePaise: 900_000 }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    routeId = r.body.id;
    assert.equal(r.body.termFeePaise, 600_000);
    stops = r.body.stops;
    assert.equal(stops[1].termFeePaise, 900_000);
    assert.equal(stops[0].termFeePaise, null);
    assert.equal((await school.admin.post('/transport/assignments', { studentId: cls.students[0].id, routeId, stopId: stops[0].id })).status, 201);
    assert.equal((await school.admin.post('/transport/assignments', { studentId: cls.students[1].id, routeId, stopId: stops[1].id })).status, 201);
    const upd = await school.admin.patch(`/transport/routes/${routeId}`, { termFeePaise: 650_000 });
    assert.equal(upd.status, 200);
  });

  it('a term bills every rider at their stop or route fee, with concessions, once', async () => {
    await school.admin.post('/fees/concessions', { studentId: cls.students[1].id, type: 'PERCENT', value: 10, reason: 'Staff child' });
    assert.equal((await school.admin.post('/fees/transport-terms', { name: 'Term 1', dueDate: plus(todayIst(), 400) })).status, 400, 'outside the year');
    assert.equal((await cls.teacher.post('/fees/transport-terms', { name: 'Term 1', dueDate: plus(todayIst(), 20) })).status, 403);
    const t = await school.admin.post('/fees/transport-terms', { name: 'Term 1', dueDate: plus(todayIst(), 20), lateFeePaise: 10_000, lateFeeGraceDays: 5 });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    termId = t.body.id;
    assert.equal((await school.admin.post('/fees/transport-terms', { name: 'Term 1', dueDate: plus(todayIst(), 20) })).status, 409);

    const g = await school.admin.post(`/fees/transport-terms/${termId}/generate`);
    assert.equal(g.status, 201, JSON.stringify(g.body));
    assert.equal(g.body.created, 2);
    assert.equal((await school.admin.post(`/fees/transport-terms/${termId}/generate`)).body.created, 0);

    const inv = (await school.admin.get(`/fees/invoices?gradeId=${cls.gradeId}&pageSize=100`)).body.items.filter((i: any) => i.kind === 'TRANSPORT');
    assert.equal(inv.length, 2, 'the class filter finds transport invoices too');
    const a0 = inv.find((i: any) => i.student.id === cls.students[0].id);
    const a1 = inv.find((i: any) => i.student.id === cls.students[1].id);
    assert.equal(a0.netPaise, 650_000);
    assert.equal(a1.grossPaise, 900_000);
    assert.equal(a1.netPaise, 810_000);
    assert.equal(a0.lateFeeRulePaise, 10_000);
    assert.equal(a0.title, 'Transport · Term 1');

    const list = (await school.admin.get('/fees/transport-terms')).body;
    assert.equal(list.seats, 2);
    assert.equal(list.terms[0].invoices, 2);
    assert.equal(list.terms[0].billedPaise, 650_000 + 810_000);
    const report = (await school.admin.get('/fees/reports/summary')).body;
    assert.ok(report.byGrade.some((g: any) => g.gradeId === cls.gradeId && g.billedPaise >= 650_000 + 810_000));

    const inbox = (await cls.students[0].parent.get('/notifications?category=FEES')).body;
    assert.ok(inbox.items.some((n: any) => n.body.includes('6,500')), JSON.stringify(inbox.items));
    assert.equal((await school.admin.delete(`/fees/transport-terms/${termId}`)).status, 409);
  });

  it('giving up a seat cancels the transport invoice not yet due', async () => {
    assert.equal((await school.admin.delete(`/transport/assignments/${cls.students[0].id}`)).status, 204);
    const inv = (await school.admin.get(`/fees/invoices?studentId=${cls.students[0].id}&pageSize=100`)).body.items.find((i: any) => i.kind === 'TRANSPORT');
    assert.equal(inv.status, 'CANCELLED');
    const other = (await school.admin.get(`/fees/invoices?studentId=${cls.students[1].id}&pageSize=100`)).body.items.find((i: any) => i.kind === 'TRANSPORT');
    assert.equal(other.status, 'DUE');
  });

  it('a term with no invoices can be removed', async () => {
    const t = await school.admin.post('/fees/transport-terms', { name: 'Spare', dueDate: plus(todayIst(), 60) });
    assert.equal((await school.admin.delete(`/fees/transport-terms/${t.body.id}`)).status, 204);
  });
});

describe('library fines through the fee desk', () => {
  async function overdueLoan(studentIdx: number, daysLate: number) {
    const book = await school.admin.post('/library/books', { title: `Fine Book ${uniqueStamp()}`, copies: 1 });
    const acc = book.body.copies[0].accessionNumber;
    const r = await school.admin.post('/library/loans', { accessionNumber: acc, studentId: cls.students[studentIdx].id });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    if (daysLate) await runFor(school.id, (tx) => tx.libraryLoan.update({ where: { id: r.body.id }, data: { dueOn: d(todayIst(-daysLate)), issuedOn: d(todayIst(-20)) } }));
    return r.body.id as string;
  }

  it('a student\'s late fine becomes an invoice the family pays at the fee desk', async () => {
    const loan = await overdueLoan(1, 5);
    const r = await school.admin.post(`/library/loans/${loan}/return`, {});
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.fineDuePaise, 1000);
    assert.ok(r.body.feeInvoice);
    assert.equal(r.body.feeInvoice.netPaise, 1000);
    const inv = (await school.admin.get(`/fees/invoices/${r.body.feeInvoice.id}`)).body;
    assert.equal(inv.kind, 'LIBRARY');
    assert.equal(inv.libraryLoanId, loan);
    assert.equal(inv.discountPaise, 0, 'concessions never reduce fines');
    assert.match(inv.lines[0].name, /^Late return · Fine Book/);
    const pay = await school.admin.post(`/fees/invoices/${inv.id}/payments`, { amountPaise: 1000, method: 'CASH' });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    const loans = (await school.admin.get('/library/loans?state=returned&pageSize=100')).body.items;
    assert.equal(loans.find((l: any) => l.id === loan).feeInvoice.status, 'PAID');
    const parentInvoices = (await cls.students[1].parent.get(`/fees/invoices/${inv.id}`));
    assert.equal(parentInvoices.status, 200);
  });

  it('waived fines are not billed; lost copies add the school\'s charge; billing can be switched off', async () => {
    const waived = await school.admin.post(`/library/loans/${await overdueLoan(0, 3)}/return`, { waiveFine: true });
    assert.equal(waived.body.feeInvoice, null);

    assert.equal((await school.admin.patch('/school', { settings: { library: { lostCopyChargePaise: 50_000 } } })).status, 200);
    const lost = await school.admin.post(`/library/loans/${await overdueLoan(0, 2)}/return`, { lost: true });
    assert.equal(lost.body.feeInvoice.netPaise, 400 + 50_000);
    assert.equal(lost.body.lostChargePaise, 50_000);
    const inv = (await school.admin.get(`/fees/invoices/${lost.body.feeInvoice.id}`)).body;
    assert.deepEqual(inv.lines.map((l: any) => l.amountPaise), [400, 50_000]);

    assert.equal((await school.admin.patch('/school', { settings: { library: { billFinesToFees: false } } })).status, 200);
    const off = await school.admin.post(`/library/loans/${await overdueLoan(0, 4)}/return`, {});
    assert.equal(off.body.fineDuePaise, 800);
    assert.equal(off.body.feeInvoice, null);
    await school.admin.patch('/school', { settings: { library: {} } });
  });
});
