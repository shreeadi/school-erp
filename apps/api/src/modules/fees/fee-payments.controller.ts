import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req,
  ServiceUnavailableException, UnauthorizedException, type RawBodyRequest,
} from '@nestjs/common';
import { ApiCookieAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentSchoolActor, Public, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly, isoDate } from '../../common/dates.js';
import { paged } from '../../common/pagination.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantDb, inSequence, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { OfflinePaymentDto, PaymentQueryDto, RefundDto, VerifyPaymentDto } from './dto.js';
import { balanceDue } from './fee-math.js';
import { PAYMENT_SELECT } from './fee-invoices.controller.js';
import { FeesService } from './fees.service.js';
import { RazorpayGateway } from './razorpay.gateway.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface WebhookPaymentEntity { id?: string; order_id?: string; amount?: number; status?: string }
interface WebhookEvent { event?: string; payload?: { payment?: { entity?: WebhookPaymentEntity }; order?: { entity?: { id?: string } } } }

/**
 * Payments. The office records cash, cheque, bank and UPI receipts
 * (fees:collect). Parents pay online through Razorpay Checkout (fees:pay):
 *   1. POST /fees/invoices/:id/checkout creates a Razorpay order for the balance;
 *   2. the browser opens Checkout with that order;
 *   3. POST /fees/payments/verify checks Razorpay's signature and issues the receipt;
 *   4. the Razorpay webhook does the same server-to-server, in case the browser
 *      never comes back. Both paths are idempotent.
 */
@ApiTags('Fees: payments')
@ApiCookieAuth()
@Controller('fees')
export class FeePaymentsController {
  private readonly log = new Logger('FeePayments');

  constructor(
    private readonly db: TenantDb,
    private readonly prisma: PrismaService,
    private readonly scope: AccessScopeService,
    private readonly settings: SchoolSettingsService,
    private readonly fees: FeesService,
    private readonly gateway: RazorpayGateway,
    private readonly audit: AuditService,
  ) {}

  @Get('online-payments')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Whether online payment is available, and in test or live mode' })
  onlineStatus() {
    return { enabled: this.gateway.enabled, provider: 'razorpay', testMode: this.gateway.enabled ? this.gateway.testMode : null, webhooks: this.gateway.webhooksEnabled };
  }

  // ───────── Offline (counter) payments ─────────
  @Post('invoices/:id/payments')
  @RequirePermissions('fees:collect')
  @ApiOperation({ summary: 'Record cash, cheque, bank transfer, UPI or card received at the counter. Issues a numbered receipt.' })
  recordOffline(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OfflinePaymentDto) {
    this.scope.requireAll(a, 'fees:collect');
    if ((dto.method === 'CHEQUE' || dto.method === 'BANK_TRANSFER') && !dto.reference) throw new BadRequestException('Enter the cheque number or bank reference');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const paidOn = dto.paidOn ? dateOnly(dto.paidOn) : today;
      if (paidOn > today) throw new BadRequestException('The payment date cannot be in the future');
      if (paidOn < addDays(today, -60)) throw new BadRequestException('Payments older than 60 days must be entered by the School Admin through a correction');
      const payment = await this.fees.recordSuccess(tx, a.schoolId, today, {
        invoiceId: id, amountPaise: dto.amountPaise, method: dto.method, reference: dto.reference, note: dto.note, collectedById: a.userId,
        paidAt: isoDate(paidOn) === isoDate(today) ? new Date() : paidOn,
      });
      return tx.feePayment.findUniqueOrThrow({ where: { id: payment.id }, select: PAYMENT_SELECT });
    });
  }

  // ───────── Online payments (Razorpay) ─────────
  @Post('invoices/:id/checkout')
  @RequirePermissions('fees:pay')
  @ApiOperation({ summary: 'Start an online payment for an invoice\'s full balance. Returns the options for Razorpay Checkout.' })
  async checkout(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.gateway.enabled) throw new ServiceUnavailableException('Online payment is not set up for this school yet. Please pay at the school office.');
    const info = await this.db.run(async (tx) => {
      const inv = await tx.feeInvoice.findFirst({
        where: { AND: [{ id }, { student: this.scope.studentWhere(a, 'fees:pay') }] },
        include: { student: { select: { firstName: true, lastName: true, admissionNumber: true } } },
      });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === 'CANCELLED') throw new ConflictException('This invoice was cancelled');
      const balance = balanceDue(inv, await this.settings.today(a.schoolId));
      if (balance === 0) throw new ConflictException('Nothing is due on this invoice');
      const school = await this.prisma.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { name: true, code: true, currency: true } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: a.userId }, select: { fullName: true, email: true, phone: true } });
      return { inv, balance, school, user };
    });
    // The gateway call happens outside the database transaction.
    const order = await this.gateway.createOrder({
      amountPaise: info.balance, currency: info.school.currency, receipt: `${info.school.code}-${info.inv.id.slice(0, 8)}-${Date.now().toString(36)}`,
      notes: { schoolId: a.schoolId, invoiceId: info.inv.id, admissionNumber: info.inv.student.admissionNumber },
    });
    if (order.amount !== info.balance) throw new ServiceUnavailableException('The payment gateway returned a different amount. Please try again.');
    await this.db.run(async (tx) => {
      await tx.feePayment.create({
        data: { schoolId: a.schoolId, invoiceId: info.inv.id, studentId: info.inv.studentId, amountPaise: info.balance, method: 'ONLINE', status: 'CREATED', gatewayOrderId: order.id, collectedById: a.userId },
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.online_checkout', entityType: 'fee_invoice', entityId: info.inv.id, metadata: { orderId: order.id, amountPaise: info.balance } });
    });
    const student = [info.inv.student.firstName, info.inv.student.lastName].filter(Boolean).join(' ');
    return {
      keyId: this.gateway.keyId, testMode: this.gateway.testMode, orderId: order.id, amountPaise: info.balance, currency: info.school.currency,
      name: info.school.name, description: `${info.inv.title} · ${student} (${info.inv.student.admissionNumber})`,
      prefill: { name: info.user.fullName, email: info.user.email, contact: info.user.phone ?? undefined },
      notes: { schoolId: a.schoolId, invoiceId: info.inv.id },
    };
  }

  /** Completes a waiting online payment. Safe to call twice (browser and webhook). */
  private async completeOnline(tx: Tx, schoolId: string, orderId: string, gatewayPaymentId: string) {
    const pending = await tx.feePayment.findUnique({ where: { gatewayOrderId: orderId } });
    if (!pending) throw new NotFoundException('Payment not found');
    if (pending.status === 'SUCCESS' || pending.status === 'REFUNDED') {
      if (pending.gatewayPaymentId && pending.gatewayPaymentId !== gatewayPaymentId) {
        this.log.warn(`Order ${orderId} was paid twice (${pending.gatewayPaymentId}, ${gatewayPaymentId}); refund the second from the Razorpay dashboard`);
      }
      return { payment: pending, alreadyRecorded: true };
    }
    const today = await this.settings.today(schoolId);
    // Money has been taken by the gateway, so it is recorded even if the invoice was settled meanwhile at the counter (then it shows as overpaid).
    const payment = await this.fees.recordSuccess(tx, schoolId, today, {
      invoiceId: pending.invoiceId, amountPaise: pending.amountPaise, method: 'ONLINE', collectedById: pending.collectedById, paidAt: new Date(),
      gatewayPaymentId, existingId: pending.id, allowOverpay: true, reference: gatewayPaymentId,
    });
    return { payment, alreadyRecorded: false };
  }

  @Post('payments/verify')
  @HttpCode(200)
  @RequirePermissions('fees:pay')
  @ApiOperation({ summary: 'Confirm a Razorpay Checkout payment with its signature and get the receipt' })
  verify(@CurrentSchoolActor() a: SchoolActor, @Body() dto: VerifyPaymentDto) {
    if (!this.gateway.verifyPaymentSignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature)) {
      throw new BadRequestException('The payment could not be verified. If money was taken, it will be confirmed automatically or refunded.');
    }
    return this.db.run(async (tx) => {
      const own = await tx.feePayment.findFirst({ where: { gatewayOrderId: dto.razorpayOrderId, student: this.scope.studentWhere(a, 'fees:pay') }, select: { id: true } });
      if (!own) throw new NotFoundException('Payment not found');
      const { payment, alreadyRecorded } = await this.completeOnline(tx, a.schoolId, dto.razorpayOrderId, dto.razorpayPaymentId);
      return { alreadyRecorded, payment: await tx.feePayment.findUniqueOrThrow({ where: { id: payment.id }, select: PAYMENT_SELECT }) };
    });
  }

  @Post('razorpay/webhook')
  @Public()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') signature?: string) {
    if (!this.gateway.webhooksEnabled) throw new ServiceUnavailableException('Webhooks are not configured');
    if (!req.rawBody || !this.gateway.verifyWebhookSignature(req.rawBody, signature)) throw new UnauthorizedException('Invalid signature');
    const event = req.body as WebhookEvent;
    const entity = event.payload?.payment?.entity;
    const orderId = entity?.order_id ?? event.payload?.order?.entity?.id;
    if (!orderId || !['payment.captured', 'order.paid', 'payment.failed'].includes(event.event ?? '')) return { ok: true, ignored: event.event ?? 'unknown' };
    // The tenant comes from our own record of the order, never from the payload.
    const rows = await this.prisma.$queryRaw<{ school_id: string | null }[]>`SELECT fees_resolve_gateway_order(${orderId}) AS school_id`;
    const schoolId = rows[0]?.school_id;
    if (!schoolId || !UUID_RE.test(schoolId)) return { ok: true, ignored: 'unknown order' };
    return this.db.runFor(schoolId, async (tx) => {
      if (event.event === 'payment.failed') {
        await tx.feePayment.updateMany({ where: { gatewayOrderId: orderId, status: 'CREATED' }, data: { status: 'FAILED' } });
        return { ok: true };
      }
      if (!entity?.id) return { ok: true, ignored: 'no payment' };
      const { alreadyRecorded } = await this.completeOnline(tx, schoolId, orderId, entity.id);
      return { ok: true, alreadyRecorded };
    });
  }

  // ───────── Reading, receipts and refunds ─────────
  @Get('payments')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Collections register (school office), newest first' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: PaymentQueryDto) {
    if (!this.scope.has(a, 'fees:collect', 'ALL') && !this.scope.has(a, 'fees:read', 'ALL')) throw new ForbiddenException('The collections register is for the school office');
    return this.db.run(async (tx) => {
      const where: Prisma.FeePaymentWhereInput = {
        status: q.status ?? { in: ['SUCCESS', 'REFUNDED'] },
        ...(q.method ? { method: q.method as Prisma.FeePaymentWhereInput['method'] } : {}),
        ...(q.studentId ? { studentId: q.studentId } : {}),
        ...(q.from || q.to ? { paidAt: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lt: addDays(dateOnly(q.to), 1) } : {}) } } : {}),
      };
      const [items, total, sum] = await inSequence(
        () => tx.feePayment.findMany({
          where, orderBy: { paidAt: 'desc' }, skip: q.skip, take: q.take,
          select: { ...PAYMENT_SELECT, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } }, invoice: { select: { id: true, title: true } } },
        }),
        () => tx.feePayment.count({ where }),
        () => tx.feePayment.aggregate({ where: { ...where, status: 'SUCCESS' }, _sum: { amountPaise: true } })
      );
      return { ...paged(items, total, q), collectedPaise: sum._sum.amountPaise ?? 0 };
    });
  }

  @Get('payments/:id')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'A receipt: the school, student, invoice lines and payment' })
  receipt(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const p = await tx.feePayment.findFirst({
        where: { id, status: { in: ['SUCCESS', 'REFUNDED'] }, student: this.scope.studentWhere(a, 'fees:read') },
        select: {
          ...PAYMENT_SELECT,
          student: {
            select: {
              id: true, firstName: true, lastName: true, admissionNumber: true,
              enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { section: { select: { name: true, grade: { select: { name: true } } } } } },
            },
          },
          invoice: { select: { id: true, title: true, dueDate: true, netPaise: true, paidPaise: true, discountPaise: true, lateFeeChargedPaise: true, status: true, academicYear: { select: { name: true } }, lines: { select: { name: true, amountPaise: true, discountPaise: true } } } },
        },
      });
      if (!p) throw new NotFoundException('Receipt not found');
      const school = await this.prisma.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { name: true, city: true, state: true, board: true, boardName: true } });
      const { enrollments, ...student } = p.student;
      const enr = enrollments[0];
      return { school, ...p, student: { ...student, section: enr ? `${enr.section.grade.name} ${enr.section.name}` : null } };
    });
  }

  @Post('payments/:id/refund')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Refund a payment in full. Online payments are refunded through Razorpay; offline ones are marked refunded.' })
  async refund(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto) {
    this.scope.requireAll(a, 'fees:manage');
    const p = await this.db.run((tx) => tx.feePayment.findUnique({ where: { id } }));
    if (!p || (p.status !== 'SUCCESS' && p.status !== 'REFUNDED')) throw new NotFoundException('Payment not found');
    if (p.status === 'REFUNDED') throw new ConflictException('This payment was already refunded');
    // For online payments the gateway refund comes first; if it fails nothing changes here.
    const gatewayRefund = p.method === 'ONLINE' && p.gatewayPaymentId ? await this.gateway.refund(p.gatewayPaymentId, p.amountPaise, { paymentId: p.id, reason: dto.reason.slice(0, 200) }) : null;
    return this.db.run(async (tx) => {
      const { count } = await tx.feePayment.updateMany({ where: { id, status: 'SUCCESS' }, data: { status: 'REFUNDED', refundedAt: new Date(), refundReason: dto.reason, gatewayRefundId: gatewayRefund?.id ?? null } });
      if (!count) throw new ConflictException('This payment was already refunded');
      await this.fees.reverse(tx, id, await this.settings.today(a.schoolId));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.payment_refunded', entityType: 'fee_payment', entityId: id, metadata: { amountPaise: p.amountPaise, method: p.method, gatewayRefundId: gatewayRefund?.id ?? null, reason: dto.reason } });
      return tx.feePayment.findUniqueOrThrow({ where: { id }, select: PAYMENT_SELECT });
    });
  }
}
