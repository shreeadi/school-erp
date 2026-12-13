/**
 * Phase 7 demo data: salaries for every staff member, last month's payroll
 * (finalised and paid) and a draft for this month, transport fees on every
 * route with two billing terms raised, and library fines billed to families.
 * Everything is synthetic. teacher@ has payslips; parent@ has transport
 * invoices and the Class 9 child's overdue-book fine is billed once returned.
 */
import { fakerEN_IN as faker } from '@faker-js/faker';

type TenantDb = import('../src/prisma/tenant-db.service.js').TenantDb;
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type FeesService = import('../src/modules/fees/fees.service.js').FeesService;
type PayrollService = import('../src/modules/payroll/payroll.service.js').PayrollService;

const { addDays, isoDate, schoolToday } = await import('../src/common/dates.js');

const BANKS: [string, string][] = [['State Bank of India', 'SBIN'], ['Canara Bank', 'CNRB'], ['HDFC Bank', 'HDFC'], ['ICICI Bank', 'ICIC'], ['Bank of Baroda', 'BARB']];

const prevMonth = (d: Date) => {
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
};

export async function seedPayroll(db: TenantDb, fees: FeesService, payroll: PayrollService, schoolId: string, seed: number, timezone: string, domain: string) {
  faker.seed(seed);
  const today = schoolToday(timezone);

  // ───────── Salaries ─────────
  await db.runFor(schoolId, async (tx: Tx) => {
    const hr = await tx.user.findFirstOrThrow({ where: { email: `hr@${domain}` } });
    const staff = await tx.staffProfile.findMany({ where: { isActive: true }, select: { id: true, staffType: true, designation: true, dateOfJoining: true } });
    for (const s of staff) {
      const senior = /principal|coordinator|pgt|head/i.test(s.designation);
      const basic = /principal/i.test(s.designation) ? faker.number.int({ min: 85, max: 110 }) * 1000_00
        : s.staffType === 'TEACHING' ? faker.number.int({ min: senior ? 48 : 30, max: senior ? 70 : 46 }) * 1000_00 : faker.number.int({ min: 16, max: 28 }) * 1000_00;
      const [bankName, code] = faker.helpers.arrayElement(BANKS);
      const salary = await tx.staffSalary.create({
        data: {
          schoolId, staffId: s.id, basicPaise: basic, effectiveFrom: s.dateOfJoining ?? addDays(today, -400), updatedById: hr.id,
          bankName, bankAccount: faker.string.numeric({ length: 12, allowLeadingZeros: false }), ifsc: `${code}0${faker.string.numeric(6)}`,
          pan: `${faker.string.alpha({ length: 5, casing: 'upper' })}${faker.string.numeric(4)}${faker.string.alpha({ length: 1, casing: 'upper' })}`,
        },
      });
      await tx.staffSalaryLine.createMany({
        data: [
          { schoolId, salaryId: salary.id, kind: 'EARNING', name: 'House rent allowance', percentOfBasic: 20, sortOrder: 0 },
          { schoolId, salaryId: salary.id, kind: 'EARNING', name: 'Conveyance allowance', amountPaise: 1600_00, sortOrder: 1 },
          { schoolId, salaryId: salary.id, kind: 'DEDUCTION', name: 'Provident fund', percentOfBasic: 12, sortOrder: 2 },
          { schoolId, salaryId: salary.id, kind: 'DEDUCTION', name: 'Professional tax', amountPaise: 200_00, sortOrder: 3 },
        ],
      });
    }
  }, { timeoutMs: 120_000 });

  // ───────── Payroll: last month paid, this month a draft ─────────
  const last = prevMonth(today);
  const thisMonth = isoDate(today).slice(0, 7);
  await db.runFor(schoolId, async (tx: Tx) => {
    const hr = await tx.user.findFirstOrThrow({ where: { email: `hr@${domain}` } });
    const accounts = await tx.user.findFirst({ where: { email: `accounts@${domain}` } });
    const run = await tx.payrollRun.create({ data: { schoolId, month: last, workingDays: 0, createdById: hr.id } });
    await payroll.finalise(tx, schoolId, run, hr.id);
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'PAID', paidAt: new Date(addDays(today, -(today.getUTCDate() - 1)).getTime() + 6 * 3_600_000), paymentReference: `NEFT-${last.replace('-', '')}-01` } });
    const draft = await tx.payrollRun.create({ data: { schoolId, month: thisMonth, workingDays: 0, createdById: accounts?.id ?? hr.id } });
    await payroll.compute(tx, schoolId, draft.id, thisMonth, [1, 2, 3, 4, 5, 6]);
    // A one-off line on a few draft payslips, as an office would add before finalising.
    const slips = faker.helpers.shuffle(await tx.payslip.findMany({ where: { runId: draft.id }, select: { id: true, staffId: true } })).slice(0, 3);
    for (const [i, s] of slips.entries()) {
      const manual = [i === 2 ? { kind: 'DEDUCTION' as const, name: 'Salary advance recovery', amountPaise: 2000_00, manual: true } : { kind: 'EARNING' as const, name: i ? 'Arrears' : 'Exam duty allowance', amountPaise: (i ? 1250 : 1500) * 100, manual: true }];
      await payroll.compute(tx, schoolId, draft.id, thisMonth, [1, 2, 3, 4, 5, 6], { staffId: s.staffId, manual });
    }
  }, { timeoutMs: 180_000 });

  // ───────── Transport fees ─────────
  const { termIds, year } = await db.runFor(schoolId, async (tx: Tx) => {
    const year = await tx.academicYear.findFirstOrThrow({ where: { isCurrent: true } });
    const routes = await tx.transportRoute.findMany({ orderBy: { code: 'asc' }, include: { stops: { orderBy: { sequence: 'asc' } } } });
    for (const [r, route] of routes.entries()) {
      const fee = (6000 + r * 500) * 100;
      await tx.transportRoute.update({ where: { id: route.id }, data: { termFeePaise: fee } });
      // The two farthest stops cost more (distance-based fee).
      for (const s of route.stops.slice(0, 2)) await tx.transportStop.update({ where: { id: s.id }, data: { termFeePaise: fee + 1500_00 } });
    }
    const start = year.startDate;
    const t1Due = addDays(start, 14);
    const t2Due = new Date(Date.UTC(start.getUTCFullYear(), 9, 15));
    const terms = [await tx.transportFeeTerm.create({ data: { schoolId, academicYearId: year.id, name: 'Term 1 (Apr–Sep)', dueDate: t1Due, lateFeePaise: 200_00, lateFeeGraceDays: 10 } })];
    if (t2Due <= year.endDate) terms.push(await tx.transportFeeTerm.create({ data: { schoolId, academicYearId: year.id, name: 'Term 2 (Oct–Mar)', dueDate: t2Due, lateFeePaise: 200_00, lateFeeGraceDays: 10 } }));
    return { termIds: terms.map((t) => t.id), year };
  });
  for (const id of termIds) await db.runFor(schoolId, (tx: Tx) => fees.generateTransportInvoices(tx, schoolId, id, null), { timeoutMs: 120_000 });
  // Most families paid the transport terms already due; a few have not.
  await db.runFor(schoolId, async (tx: Tx) => {
    const accounts = await tx.user.findFirst({ where: { email: `accounts@${domain}` } });
    const due = await tx.feeInvoice.findMany({ where: { kind: 'TRANSPORT', academicYearId: year.id, status: 'DUE', dueDate: { lte: today } }, orderBy: { dueDate: 'asc' } });
    for (const inv of due) {
      if (faker.number.int({ min: 1, max: 100 }) > 82) continue;
      let on = addDays(inv.dueDate, -faker.number.int({ min: 0, max: 12 }));
      if (on > today) on = today;
      const method = faker.helpers.arrayElement(['CASH', 'UPI', 'BANK_TRANSFER'] as const);
      await fees.recordSuccess(tx, schoolId, on, {
        invoiceId: inv.id, amountPaise: inv.netPaise, method, reference: method === 'CASH' ? null : `UTR${faker.string.numeric(10)}`,
        collectedById: accounts?.id ?? null, paidAt: new Date(`${isoDate(on)}T06:30:00Z`),
      });
    }
  }, { timeoutMs: 180_000 });

  // ───────── Library fines billed to families ─────────
  await db.runFor(schoolId, async (tx: Tx) => {
    const late = await tx.libraryLoan.findMany({
      where: { studentId: { not: null }, returnedOn: { not: null }, finePaise: { gt: 0 }, fineWaived: false, feeInvoice: null },
      include: { copy: { include: { book: true } } }, take: 12,
    });
    for (const l of late) {
      await fees.billLibraryCharge(tx, schoolId, { loanId: l.id, studentId: l.studentId!, bookTitle: l.copy.book.title, finePaise: l.finePaise, lostPaise: 0, today: l.returnedOn!, actorUserId: null });
    }
  }, { timeoutMs: 120_000 });
}
