import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { paged } from '../../common/pagination.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, inSequence } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CancelInvoiceDto, InvoiceQueryDto } from './dto.js';
import { lateFeeDue, statusFor } from './fee-math.js';
import { INVOICE_SELECT, presentInvoice } from './fees.service.js';

export const PAYMENT_SELECT = {
  id: true, amountPaise: true, method: true, status: true, receiptNumber: true, reference: true, note: true, paidAt: true,
  refundedAt: true, refundReason: true, gatewayPaymentId: true, createdAt: true, invoiceId: true,
  collectedBy: { select: { id: true, fullName: true, userType: true } },
} satisfies Prisma.FeePaymentSelect;

/**
 * Invoices: the school office sees every student's, a parent only their
 * children's (fees:read LINKED). An invoice outside the caller's scope is a 404.
 */
@ApiTags('Fees: invoices')
@ApiCookieAuth()
@Controller('fees')
export class FeeInvoicesController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService) {}

  @Get('invoices')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Invoices with today\'s balance and late fee. Filters: student, section, class, status, overdue.' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: InvoiceQueryDto) {
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const and: Prisma.FeeInvoiceWhereInput[] = [
        { student: this.scope.studentWhere(a, 'fees:read') },
        q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } },
      ];
      if (q.studentId) and.push({ studentId: q.studentId });
      if (q.sectionId) and.push({ student: { enrollments: { some: { sectionId: q.sectionId, status: 'ACTIVE' } } } });
      if (q.gradeId) {
        and.push({
          OR: [
            { structure: { gradeId: q.gradeId } },
            { structureId: null, student: { enrollments: { some: { status: 'ACTIVE', section: { gradeId: q.gradeId }, academicYear: q.academicYearId ? { id: q.academicYearId } : { isCurrent: true } } } } },
          ],
        });
      }
      if (q.status) and.push({ status: q.status });
      if (q.overdue) and.push({ status: { in: ['DUE', 'PARTIAL'] }, dueDate: { lt: today } });
      if (q.search) {
        and.push({ student: { OR: [{ firstName: { contains: q.search, mode: 'insensitive' } }, { lastName: { contains: q.search, mode: 'insensitive' } }, { admissionNumber: { contains: q.search, mode: 'insensitive' } }] } });
      }
      const where = { AND: and };
      const [items, total] = await inSequence(
        () => tx.feeInvoice.findMany({ where, select: INVOICE_SELECT, orderBy: [{ dueDate: 'asc' }, { student: { firstName: 'asc' } }], skip: q.skip, take: q.take }),
        () => tx.feeInvoice.count({ where })
      );
      return paged(items.map((i) => presentInvoice(i, today)), total, q);
    });
  }

  @Get('invoices/:id')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'One invoice with its lines and payments' })
  get(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const inv = await tx.feeInvoice.findFirst({
        where: { AND: [{ id }, { student: this.scope.studentWhere(a, 'fees:read') }] },
        select: {
          ...INVOICE_SELECT,
          lines: { select: { id: true, name: true, amountPaise: true, discountPaise: true, feeHead: { select: { id: true, code: true } } }, orderBy: { name: 'asc' } },
          payments: { where: { status: { in: ['SUCCESS', 'REFUNDED'] } }, select: PAYMENT_SELECT, orderBy: { paidAt: 'asc' } },
        },
      });
      if (!inv) throw new NotFoundException('Invoice not found');
      return presentInvoice(inv, today);
    });
  }

  @Get('students/:studentId')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'A student\'s fee account for a year: totals, invoices, payments and concessions' })
  student(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string, @Query('academicYearId') academicYearId?: string) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'fees:read');
      const today = await this.settings.today(a.schoolId);
      const yearWhere = academicYearId ? { academicYearId } : { academicYear: { isCurrent: true } };
      const invoices = (await tx.feeInvoice.findMany({ where: { studentId, ...yearWhere }, select: INVOICE_SELECT, orderBy: { dueDate: 'asc' } })).map((i) => presentInvoice(i, today));
      const payments = await tx.feePayment.findMany({ where: { studentId, status: { in: ['SUCCESS', 'REFUNDED'] }, invoice: yearWhere }, select: PAYMENT_SELECT, orderBy: { paidAt: 'desc' } });
      const concessions = await tx.feeConcession.findMany({
        where: { studentId, revokedAt: null, ...yearWhere },
        select: { id: true, type: true, value: true, reason: true, feeHead: { select: { id: true, name: true } } },
      });
      const live = invoices.filter((i) => i.status !== 'CANCELLED');
      const sum = (f: (i: (typeof live)[number]) => number) => live.reduce((n, i) => n + f(i), 0);
      const next = live.filter((i) => i.balancePaise > 0).sort((x, y) => x.dueDate.getTime() - y.dueDate.getTime())[0] ?? null;
      return {
        totals: {
          billedPaise: sum((i) => i.netPaise), discountPaise: sum((i) => i.discountPaise), lateFeePaise: sum((i) => i.lateFeePaise),
          paidPaise: sum((i) => i.paidPaise), duePaise: sum((i) => i.balancePaise), overduePaise: sum((i) => (i.overdue ? i.balancePaise : 0)),
        },
        nextDue: next ? { invoiceId: next.id, title: next.title, dueDate: next.dueDate, balancePaise: next.balancePaise, overdue: next.overdue } : null,
        invoices, payments, concessions,
        canPayOnline: this.scope.has(a, 'fees:pay'),
      };
    });
  }

  @Post('invoices/:id/waive-late-fee')
  @RequirePermissions('fees:manage')
  waiveLateFee(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const inv = await tx.feeInvoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === 'CANCELLED') throw new ConflictException('This invoice was cancelled');
      if (inv.lateFeeWaived) throw new ConflictException('The late fee is already waived');
      if (inv.lateFeeChargedPaise > 0) throw new ConflictException('The late fee was already paid on this invoice. Refund the payment instead.');
      const waived = lateFeeDue(inv, today);
      await tx.feeInvoice.update({ where: { id }, data: { lateFeeWaived: true, status: statusFor(inv.netPaise, 0, inv.paidPaise) } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.late_fee_waived', entityType: 'fee_invoice', entityId: id, metadata: { waivedPaise: waived } });
      return presentInvoice(await tx.feeInvoice.findUniqueOrThrow({ where: { id }, select: INVOICE_SELECT }), today);
    });
  }

  @Post('invoices/:id/cancel')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Cancel an invoice that has no payments (e.g. raised in error, or the student left)' })
  cancel(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelInvoiceDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const inv = await tx.feeInvoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === 'CANCELLED') throw new ConflictException('This invoice is already cancelled');
      if (inv.paidPaise > 0) throw new ConflictException('Payments were taken on this invoice. Refund them first.');
      await tx.feeInvoice.update({ where: { id }, data: { status: 'CANCELLED', cancelledReason: dto.reason } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.invoice_cancelled', entityType: 'fee_invoice', entityId: id, metadata: { reason: dto.reason } });
      return presentInvoice(await tx.feeInvoice.findUniqueOrThrow({ where: { id }, select: INVOICE_SELECT }), today);
    });
  }
}
