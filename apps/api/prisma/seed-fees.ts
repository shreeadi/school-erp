/**
 * Phase 3 demo data: fee heads, a three-term fee structure per class, a few
 * concessions, and a realistic payment history (most families paid on time,
 * some part-paid, some overdue). All amounts are synthetic.
 */
import { fakerEN_IN as faker } from '@faker-js/faker';

type TenantDb = import('../src/prisma/tenant-db.service.js').TenantDb;
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type FeesService = import('../src/modules/fees/fees.service.js').FeesService;

const { addDays, isoDate, schoolToday } = await import('../src/common/dates.js');
const { balanceDue } = await import('../src/modules/fees/fee-math.js');

const rupees = (r: number) => Math.round(r * 100);

export async function seedFees(db: TenantDb, fees: FeesService, schoolId: string, seed: number, timezone: string, demoParentEmail: string) {
  faker.seed(seed);
  const today = schoolToday(timezone);

  await db.runFor(schoolId, async (tx: Tx) => {
    const year = await tx.academicYear.findFirstOrThrow({ where: { isCurrent: true } });
    const admin = await tx.user.findFirstOrThrow({ where: { roles: { some: { role: { key: 'SCHOOL_ADMIN' } } } } });
    const heads = {
      tuition: await tx.feeHead.create({ data: { schoolId, name: 'Tuition fee', code: 'TUITION' } }),
      development: await tx.feeHead.create({ data: { schoolId, name: 'Development fee', code: 'DEV', description: 'Buildings, labs and library' } }),
      lab: await tx.feeHead.create({ data: { schoolId, name: 'Science lab fee', code: 'LAB' } }),
      activity: await tx.feeHead.create({ data: { schoolId, name: 'Activities and sports', code: 'ACT' } }),
    };

    // Terms: early in the year, about a third in, about two thirds in.
    const span = Math.round((year.endDate.getTime() - year.startDate.getTime()) / 86_400_000);
    const terms = [
      { name: 'Term 1', due: addDays(year.startDate, 14) },
      { name: 'Term 2', due: addDays(year.startDate, Math.round(span / 3)) },
      { name: 'Term 3', due: addDays(year.startDate, Math.round((2 * span) / 3)) },
    ];
    const grades = await tx.grade.findMany({ orderBy: { sortOrder: 'asc' } });
    for (const g of grades) {
      const level = Math.max(1, g.sortOrder);
      const tuition = rupees(9_000 + level * 900);
      const structure = await tx.feeStructure.create({
        data: { schoolId, academicYearId: year.id, gradeId: g.id, name: `Annual fees ${year.name}`, lateFeePaise: rupees(250), lateFeeGraceDays: 7 },
      });
      for (const [i, t] of terms.entries()) {
        const lines = [{ feeHeadId: heads.tuition.id, amountPaise: tuition }, { feeHeadId: heads.activity.id, amountPaise: rupees(1_200) }];
        if (i === 0) lines.push({ feeHeadId: heads.development.id, amountPaise: rupees(5_000) });
        if (i === 0 && level >= 6) lines.push({ feeHeadId: heads.lab.id, amountPaise: rupees(2_500) });
        await tx.feeInstallment.create({ data: { schoolId, structureId: structure.id, name: t.name, dueDate: t.due, sortOrder: i, lines: { createMany: { data: lines } } } });
      }
    }

    // Concessions: siblings get 10% off tuition, a few merit scholarships of 50%.
    const students = await tx.student.findMany({ where: { status: 'ACTIVE', enrollments: { some: { academicYearId: year.id, status: 'ACTIVE' } } }, select: { id: true, guardians: { select: { guardianId: true } } } });
    const familySize = new Map<string, number>();
    for (const s of students) for (const g of s.guardians) familySize.set(g.guardianId, (familySize.get(g.guardianId) ?? 0) + 1);
    for (const s of students) {
      if (s.guardians.some((g) => (familySize.get(g.guardianId) ?? 0) > 1)) {
        await tx.feeConcession.create({ data: { schoolId, studentId: s.id, academicYearId: year.id, feeHeadId: heads.tuition.id, type: 'PERCENT', value: 10, reason: 'Sibling concession', grantedById: admin.id } });
      } else if (faker.number.int({ min: 1, max: 100 }) <= 3) {
        await tx.feeConcession.create({ data: { schoolId, studentId: s.id, academicYearId: year.id, feeHeadId: heads.tuition.id, type: 'PERCENT', value: 50, reason: 'Merit scholarship', grantedById: admin.id } });
      }
    }
  }, { timeoutMs: 60_000 });

  const structures = await db.runFor(schoolId, (tx: Tx) => tx.feeStructure.findMany({ select: { id: true } }));
  for (const s of structures) await db.runFor(schoolId, (tx: Tx) => fees.generateInvoices(tx, schoolId, s.id), { timeoutMs: 120_000 });

  // Payment history for installments already due.
  await db.runFor(schoolId, async (tx: Tx) => {
    const accountant = await tx.user.findFirst({ where: { roles: { some: { role: { key: 'ACCOUNTANT' } } } } });
    const demoParent = await tx.guardian.findFirst({ where: { user: { email: demoParentEmail } }, select: { students: { select: { studentId: true }, orderBy: { student: { admissionNumber: 'asc' } } } } });
    const demoChildren = demoParent?.students.map((s) => s.studentId) ?? [];
    const invoices = await tx.feeInvoice.findMany({ where: { dueDate: { lte: addDays(today, 20) }, status: 'DUE' }, orderBy: { dueDate: 'asc' } });
    const plan: { invoiceId: string; amountPaise: number; on: Date; method: 'CASH' | 'UPI' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD' }[] = [];
    for (const inv of invoices) {
      // The demo parent's first child owes the latest installment (so the online payment can be tried); the second is fully paid.
      const isLatest = inv.dueDate > addDays(today, -60);
      if (demoChildren[0] === inv.studentId && isLatest) continue;
      const roll = demoChildren[1] === inv.studentId ? 1 : faker.number.int({ min: 1, max: 100 });
      if (inv.dueDate > today && roll > 40) continue; // not due yet: some pay early
      const onTime = faker.number.int({ min: 1, max: 100 }) <= 80;
      let on = addDays(inv.dueDate, onTime ? -faker.number.int({ min: 0, max: 10 }) : faker.number.int({ min: 8, max: 25 }));
      if (on > today) on = today;
      const method = faker.helpers.weightedArrayElement([{ value: 'UPI' as const, weight: 45 }, { value: 'CASH' as const, weight: 20 }, { value: 'BANK_TRANSFER' as const, weight: 20 }, { value: 'CHEQUE' as const, weight: 10 }, { value: 'CARD' as const, weight: 5 }]);
      if (roll <= 78) plan.push({ invoiceId: inv.id, amountPaise: -1, on, method }); // in full (amount worked out on the day)
      else if (roll <= 88) plan.push({ invoiceId: inv.id, amountPaise: Math.round(inv.netPaise / 2), on, method });
      // else: unpaid, overdue
    }
    plan.sort((x, y) => x.on.getTime() - y.on.getTime());
    for (const p of plan) {
      const inv = await tx.feeInvoice.findUniqueOrThrow({ where: { id: p.invoiceId } });
      const amount = p.amountPaise > 0 ? p.amountPaise : balanceDue(inv, p.on);
      if (amount <= 0) continue;
      await fees.recordSuccess(tx, schoolId, p.on, {
        invoiceId: p.invoiceId, amountPaise: amount, method: p.method, collectedById: accountant?.id ?? null,
        reference: p.method === 'CHEQUE' ? `CHQ ${faker.string.numeric(6)}` : p.method === 'BANK_TRANSFER' || p.method === 'UPI' ? faker.string.alphanumeric({ length: 12, casing: 'upper' }) : null,
        paidAt: new Date(`${isoDate(p.on)}T${String(faker.number.int({ min: 4, max: 11 })).padStart(2, '0')}:${String(faker.number.int({ min: 0, max: 59 })).padStart(2, '0')}:00Z`),
      });
    }
  }, { timeoutMs: 300_000 });
}
