import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { FeePaymentMethod } from '../../generated/prisma/enums.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { applyConcessions, balanceDue, formatInr, lateFeeDue, receiptNumber, statusFor } from './fee-math.js';

export const INVOICE_SELECT = {
  id: true, title: true, dueDate: true, grossPaise: true, discountPaise: true, netPaise: true, paidPaise: true,
  lateFeeRulePaise: true, lateFeeGraceDays: true, lateFeeChargedPaise: true, lateFeeWaived: true, status: true, cancelledReason: true,
  createdAt: true, academicYearId: true, structureId: true, installmentId: true,
  student: {
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true,
      enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { rollNumber: true, section: { select: { id: true, name: true, grade: { select: { id: true, name: true } } } } } },
    },
  },
} satisfies Prisma.FeeInvoiceSelect;

type InvoiceRow = Prisma.FeeInvoiceGetPayload<{ select: typeof INVOICE_SELECT }>;

/** Adds what a reader needs and the database doesn't store: today's late fee, balance and overdue days. */
export function presentInvoice(inv: InvoiceRow, today: Date) {
  const lateFee = lateFeeDue(inv, today);
  const balance = balanceDue(inv, today);
  const enr = inv.student.enrollments[0];
  const { enrollments: _e, ...student } = inv.student;
  return {
    ...inv,
    student,
    section: enr ? { id: enr.section.id, label: `${enr.section.grade.name} ${enr.section.name}`, rollNumber: enr.rollNumber } : null,
    lateFeePaise: lateFee,
    balancePaise: balance,
    overdue: balance > 0 && today > inv.dueDate,
    daysOverdue: balance > 0 && today > inv.dueDate ? Math.round((today.getTime() - inv.dueDate.getTime()) / 86_400_000) : 0,
  };
}

/**
 * Billing rules shared by the fee controllers: raising invoices from a
 * structure, re-pricing after a concession changes, taking and reversing
 * payments with gap-free receipt numbers. Every method runs inside the
 * caller's tenant transaction.
 */
@Injectable()
export class FeesService {
  constructor(private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  private async activeConcessions(tx: Tx, studentIds: string[], academicYearId: string) {
    const rows = await tx.feeConcession.findMany({ where: { studentId: { in: studentIds }, academicYearId, revokedAt: null }, orderBy: { createdAt: 'asc' } });
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.studentId, [...(by.get(r.studentId) ?? []), r]);
    return by;
  }

  /**
   * Raises one invoice per installment for every student actively enrolled in
   * the structure's class that year. Students who already have an invoice for
   * an installment are skipped, so this can be run again after new admissions.
   */
  async generateInvoices(tx: Tx, schoolId: string, structureId: string) {
    const structure = await tx.feeStructure.findUnique({
      where: { id: structureId },
      include: { academicYear: true, grade: true, installments: { orderBy: { sortOrder: 'asc' }, include: { lines: { include: { feeHead: true } } } } },
    });
    if (!structure) throw new NotFoundException('Fee structure not found');
    if (!structure.installments.length) throw new BadRequestException('Add at least one installment first');
    const enrollments = await tx.enrollment.findMany({
      where: { academicYearId: structure.academicYearId, status: 'ACTIVE', section: { gradeId: structure.gradeId }, student: { status: 'ACTIVE' } },
      select: { studentId: true },
    });
    const studentIds = enrollments.map((e) => e.studentId);
    const existing = new Set((await tx.feeInvoice.findMany({ where: { structureId, studentId: { in: studentIds } }, select: { studentId: true, installmentId: true } })).map((r) => `${r.studentId}:${r.installmentId}`));
    const concessions = await this.activeConcessions(tx, studentIds, structure.academicYearId);
    let created = 0;
    for (const studentId of studentIds) {
      for (const inst of structure.installments) {
        if (existing.has(`${studentId}:${inst.id}`)) continue;
        const lines = inst.lines.map((l) => ({ feeHeadId: l.feeHeadId, amountPaise: l.amountPaise, name: l.feeHead.name }));
        const discounts = applyConcessions(lines, concessions.get(studentId) ?? []);
        const gross = lines.reduce((n, l) => n + l.amountPaise, 0);
        const discount = discounts.reduce((n, d) => n + d, 0);
        await tx.feeInvoice.create({
          data: {
            schoolId, studentId, academicYearId: structure.academicYearId, structureId, installmentId: inst.id,
            title: `${structure.name} · ${inst.name}`, dueDate: inst.dueDate,
            grossPaise: gross, discountPaise: discount, netPaise: gross - discount, status: gross - discount === 0 ? 'PAID' : 'DUE',
            lateFeeRulePaise: structure.lateFeePaise, lateFeeGraceDays: structure.lateFeeGraceDays,
            lines: { createMany: { data: lines.map((l, i) => ({ feeHeadId: l.feeHeadId, name: l.name, amountPaise: l.amountPaise, discountPaise: discounts[i] })) } },
          },
        });
        created++;
      }
    }
    await this.audit.record(tx, { schoolId, action: 'fees.invoices_generated', entityType: 'fee_structure', entityId: structureId, metadata: { created, students: studentIds.length } });
    return { created, students: studentIds.length, installments: structure.installments.length };
  }

  /**
   * Re-applies a student's concessions to their invoices for a year. Only
   * invoices with nothing paid yet are re-priced; anything already part-paid
   * keeps the amounts the family paid against.
   */
  async repriceStudent(tx: Tx, studentId: string, academicYearId: string) {
    const concessions = (await this.activeConcessions(tx, [studentId], academicYearId)).get(studentId) ?? [];
    const invoices = await tx.feeInvoice.findMany({ where: { studentId, academicYearId, paidPaise: 0, status: { in: ['DUE', 'PAID'] } }, include: { lines: { orderBy: { id: 'asc' } } } });
    let repriced = 0;
    for (const inv of invoices) {
      if (inv.status === 'PAID' && inv.netPaise !== 0) continue; // fully paid at zero cost only
      const discounts = applyConcessions(inv.lines, concessions);
      const discount = discounts.reduce((n, d) => n + d, 0);
      if (discount === inv.discountPaise && inv.lines.every((l, i) => l.discountPaise === discounts[i])) continue;
      for (const [i, l] of inv.lines.entries()) await tx.feeInvoiceLine.update({ where: { id: l.id }, data: { discountPaise: discounts[i] } });
      const net = inv.grossPaise - discount;
      await tx.feeInvoice.update({ where: { id: inv.id }, data: { discountPaise: discount, netPaise: net, status: net === 0 ? 'PAID' : 'DUE' } });
      repriced++;
    }
    return repriced;
  }

  /** Next receipt number for the school and year. The row lock serialises concurrent payments, so numbers have no gaps or repeats. */
  async nextReceiptNumber(tx: Tx, schoolId: string, academicYearId: string) {
    const rows = await tx.$queryRaw<{ last: number }[]>`
      INSERT INTO fee_receipt_counters (school_id, academic_year_id, last) VALUES (${schoolId}::uuid, ${academicYearId}::uuid, 1)
      ON CONFLICT (school_id, academic_year_id) DO UPDATE SET last = fee_receipt_counters.last + 1
      RETURNING last`;
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: academicYearId }, select: { name: true } });
    return receiptNumber(year.name, Number(rows[0].last));
  }

  /**
   * Records money received against an invoice: locks in any late fee owed today,
   * numbers the receipt, and moves the invoice to PARTIAL or PAID. `existingId`
   * completes an online payment row that was waiting for the gateway.
   */
  async recordSuccess(
    tx: Tx, schoolId: string, today: Date,
    p: { invoiceId: string; amountPaise: number; method: FeePaymentMethod; reference?: string | null; note?: string | null; collectedById: string | null; paidAt: Date; gatewayPaymentId?: string; existingId?: string; allowOverpay?: boolean },
  ) {
    // Lock the invoice row so two payments can't both pass the balance check.
    await tx.$executeRaw`SELECT 1 FROM fee_invoices WHERE id = ${p.invoiceId}::uuid FOR UPDATE`;
    const inv = await tx.feeInvoice.findUnique({ where: { id: p.invoiceId } });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'CANCELLED' && !p.allowOverpay) throw new ConflictException('This invoice was cancelled');
    const balance = balanceDue(inv, today);
    if (!p.allowOverpay) {
      if (balance === 0) throw new ConflictException('Nothing is due on this invoice');
      if (p.amountPaise > balance) throw new BadRequestException(`The amount is more than the ${formatInr(balance)} due`);
    }
    const late = lateFeeDue(inv, today);
    const paid = inv.paidPaise + p.amountPaise;
    const receipt = await this.nextReceiptNumber(tx, schoolId, inv.academicYearId);
    const data = {
      amountPaise: p.amountPaise, method: p.method, status: 'SUCCESS' as const, receiptNumber: receipt, reference: p.reference ?? null, note: p.note ?? null,
      collectedById: p.collectedById, paidAt: p.paidAt, gatewayPaymentId: p.gatewayPaymentId,
    };
    const payment = p.existingId
      ? await tx.feePayment.update({ where: { id: p.existingId }, data })
      : await tx.feePayment.create({ data: { schoolId, invoiceId: inv.id, studentId: inv.studentId, ...data } });
    await tx.feeInvoice.update({
      where: { id: inv.id },
      data: {
        paidPaise: paid,
        lateFeeChargedPaise: late > 0 ? late : inv.lateFeeChargedPaise,
        ...(inv.status === 'CANCELLED' ? {} : { status: statusFor(inv.netPaise, late, paid) }),
      },
    });
    await this.audit.record(tx, {
      schoolId, action: 'fees.payment_received', entityType: 'fee_payment', entityId: payment.id,
      metadata: { invoiceId: inv.id, receipt, amountPaise: p.amountPaise, method: p.method, overpaidPaise: Math.max(0, p.amountPaise - balance) },
      ...(p.collectedById === null ? { actorUserId: null } : {}),
    });
    await this.notifications.notifyFamilies(tx, schoolId, [inv.studentId], {
      template: 'fees.receipt', params: { amount: formatInr(p.amountPaise), invoice: inv.title, receipt }, link: `/fees/receipts/${payment.id}`, dedupe: () => `receipt:${payment.id}`,
    });
    return payment;
  }

  /** Takes a refunded payment off its invoice. */
  async reverse(tx: Tx, paymentId: string, today: Date) {
    const pay = await tx.feePayment.findUniqueOrThrow({ where: { id: paymentId } });
    await tx.$executeRaw`SELECT 1 FROM fee_invoices WHERE id = ${pay.invoiceId}::uuid FOR UPDATE`;
    const inv = await tx.feeInvoice.findUniqueOrThrow({ where: { id: pay.invoiceId } });
    const paid = Math.max(0, inv.paidPaise - pay.amountPaise);
    const late = lateFeeDue({ ...inv, status: inv.status === 'PAID' ? 'PARTIAL' : inv.status }, today);
    await tx.feeInvoice.update({ where: { id: inv.id }, data: { paidPaise: paid, ...(inv.status === 'CANCELLED' ? {} : { status: statusFor(inv.netPaise, late, paid) }) } });
  }
}
