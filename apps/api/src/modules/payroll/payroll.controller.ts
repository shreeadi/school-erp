import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Header, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { dateOnly, isoDate } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { formatInr } from '../fees/fee-math.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AdjustPayslipDto, CreateRunDto, PayRunDto, SalaryDto } from './dto.js';
import { computePay, lossOfPay, monthLabel, monthRange, type PayLine, workingDates } from './payroll-math.js';

const SALARY_SELECT = {
  id: true, basicPaise: true, effectiveFrom: true, bankName: true, bankAccount: true, ifsc: true, pan: true, updatedAt: true,
  lines: { select: { id: true, kind: true, name: true, amountPaise: true, percentOfBasic: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.StaffSalarySelect;

const SLIP_SELECT = {
  id: true, workingDays: true, paidDays: true, lopDays: true, grossPaise: true, deductionsPaise: true, netPaise: true, lines: true, lopDetail: true, note: true,
  staff: { select: { id: true, employeeCode: true, designation: true, user: { select: { fullName: true } }, department: { select: { name: true } } } },
  run: { select: { id: true, month: true, status: true, finalisedAt: true, paidAt: true } },
} satisfies Prisma.PayslipSelect;

type SlipRow = Prisma.PayslipGetPayload<{ select: typeof SLIP_SELECT }>;
const presentSlip = (s: SlipRow) => ({ ...s, workingDays: Number(s.workingDays), paidDays: Number(s.paidDays), lopDays: Number(s.lopDays), monthLabel: monthLabel(s.run.month) });
const maskAccount = (a: string | null) => (a ? `••••${a.slice(-4)}` : null);

/**
 * Monthly payroll on top of staff attendance and leave. A run is prepared as
 * a draft (loss of pay from absences, half days, unpaid leave and days before
 * joining; library fines of staff), can be adjusted, then finalised (locked,
 * staff are notified and see their payslip) and marked paid.
 */
@ApiTags('Payroll')
@ApiCookieAuth()
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly db: TenantDb,
    private readonly scope: AccessScopeService,
    private readonly settings: SchoolSettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────── Salaries ─────────
  @Get('salaries')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Every active staff member with their salary (or none yet)' })
  salaries(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'payroll:read');
    return this.db.run(async (tx) => {
      const staff = await tx.staffProfile.findMany({
        where: { isActive: true },
        select: { id: true, employeeCode: true, designation: true, staffType: true, dateOfJoining: true, user: { select: { fullName: true } }, salary: { select: SALARY_SELECT } },
        orderBy: { user: { fullName: 'asc' } },
      });
      return staff.map((s) => ({
        staffId: s.id, name: s.user.fullName, employeeCode: s.employeeCode, designation: s.designation, staffType: s.staffType, dateOfJoining: s.dateOfJoining,
        salary: s.salary ? { ...this.presentSalary(s.salary), monthly: computePay({ basicPaise: s.salary.basicPaise, lines: s.salary.lines.map((l) => ({ ...l, percentOfBasic: l.percentOfBasic === null ? null : Number(l.percentOfBasic) })), workingDays: 1, paidDays: 1 }) } : null,
      }));
    });
  }

  @Get('salaries/:staffId')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'One staff member\'s salary (staff can read their own)' })
  salary(@CurrentSchoolActor() a: SchoolActor, @Param('staffId', ParseUUIDPipe) staffId: string) {
    if (!this.scope.has(a, 'payroll:read', 'ALL') && staffId !== a.staffId) throw new NotFoundException('Salary not found');
    return this.db.run(async (tx) => {
      const s = await tx.staffSalary.findUnique({ where: { staffId_schoolId: { staffId, schoolId: a.schoolId } }, select: SALARY_SELECT });
      if (!s) throw new NotFoundException('No salary has been set for this staff member');
      return this.presentSalary(s);
    });
  }

  @Put('salaries/:staffId')
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'Set a staff member\'s salary (never your own)' })
  setSalary(@CurrentSchoolActor() a: SchoolActor, @Param('staffId', ParseUUIDPipe) staffId: string, @Body() dto: SalaryDto) {
    this.scope.requireAll(a, 'payroll:manage');
    if (staffId === a.staffId) throw new ForbiddenException('Someone else must set your own salary');
    const names = dto.lines.map((l) => l.name.trim().toLowerCase());
    if (new Set(names).size !== names.length || names.includes('basic')) throw new BadRequestException('Each salary line needs its own name (and "Basic" is set separately)');
    for (const l of dto.lines) {
      const fixed = l.amountPaise !== undefined && l.amountPaise !== null;
      const pct = l.percentOfBasic !== undefined && l.percentOfBasic !== null;
      if (fixed === pct) throw new BadRequestException(`"${l.name}" needs either a fixed amount or a percentage of basic`);
    }
    return this.db.run(async (tx) => {
      const staff = await tx.staffProfile.findUnique({ where: { id: staffId }, select: { id: true, isActive: true } });
      if (!staff?.isActive) throw new NotFoundException('Staff member not found');
      const data = { basicPaise: dto.basicPaise, effectiveFrom: dateOnly(dto.effectiveFrom), bankName: dto.bankName ?? null, bankAccount: dto.bankAccount ?? null, ifsc: dto.ifsc ?? null, pan: dto.pan ?? null, updatedById: a.userId };
      const s = await tx.staffSalary.upsert({ where: { staffId_schoolId: { staffId, schoolId: a.schoolId } }, create: { schoolId: a.schoolId, staffId, ...data }, update: data });
      await tx.staffSalaryLine.deleteMany({ where: { salaryId: s.id } });
      if (dto.lines.length) {
        await tx.staffSalaryLine.createMany({
          data: dto.lines.map((l, i) => ({ schoolId: a.schoolId, salaryId: s.id, kind: l.kind, name: l.name.trim(), amountPaise: l.amountPaise ?? null, percentOfBasic: l.percentOfBasic ?? null, sortOrder: i })),
        });
      }
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.salary_set', entityType: 'staff', entityId: staffId, metadata: { basicPaise: dto.basicPaise, lines: dto.lines.length } });
      return this.presentSalary(await tx.staffSalary.findUniqueOrThrow({ where: { id: s.id }, select: SALARY_SELECT }));
    });
  }

  // ───────── Runs ─────────
  @Get('runs')
  @RequirePermissions('payroll:read')
  runs(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'payroll:read');
    return this.db.run((tx) => tx.payrollRun.findMany({ orderBy: { month: 'desc' }, take: 36 }).then((rows) => rows.map((r) => ({ ...r, monthLabel: monthLabel(r.month) }))));
  }

  @Post('runs')
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'Prepare a month\'s payroll as a draft from salaries, attendance and leave' })
  createRun(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateRunDto) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      if (monthRange(dto.month).start > today) throw new BadRequestException('Payroll can be prepared from the first day of the month');
      if (await tx.payrollRun.findUnique({ where: { schoolId_month: { schoolId: a.schoolId, month: dto.month } } })) throw new ConflictException(`Payroll for ${monthLabel(dto.month)} already exists`);
      const cfg = await this.settings.get(a.schoolId);
      const run = await tx.payrollRun.create({ data: { schoolId: a.schoolId, month: dto.month, workingDays: workingDates(dto.month, cfg.workingDays).length, createdById: a.userId } });
      const result = await this.compute(tx, a.schoolId, run.id, dto.month, cfg.workingDays);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.run_prepared', entityType: 'payroll_run', entityId: run.id, metadata: { month: dto.month, staff: result.staffCount } });
      return this.runDetail(tx, run.id);
    }, { timeoutMs: 60_000 });
  }

  @Get('runs/:id')
  @RequirePermissions('payroll:read')
  run(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'payroll:read');
    return this.db.run((tx) => this.runDetail(tx, id));
  }

  @Post('runs/:id/recalculate')
  @HttpCode(200)
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'Recompute a draft after attendance, leave or salary changes (adjustments are kept)' })
  recalculate(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const run = await this.draft(tx, id);
      await this.compute(tx, a.schoolId, id, run.month, (await this.settings.get(a.schoolId)).workingDays);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.run_recalculated', entityType: 'payroll_run', entityId: id });
      return this.runDetail(tx, id);
    }, { timeoutMs: 60_000 });
  }

  @Patch('payslips/:id')
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'One-off earnings or deductions on a draft payslip (bonus, arrears, advance recovery)' })
  adjust(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdjustPayslipDto) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const slip = await tx.payslip.findUnique({ where: { id }, select: { id: true, runId: true, staffId: true } });
      if (!slip) throw new NotFoundException('Payslip not found');
      if (slip.staffId === a.staffId) throw new ForbiddenException('Someone else must adjust your own payslip');
      const run = await this.draft(tx, slip.runId);
      await tx.payslip.update({ where: { id }, data: { note: dto.note ?? null } });
      const manual: PayLine[] = dto.adjustments.map((x) => ({ kind: x.kind, name: x.name.trim(), amountPaise: x.amountPaise, manual: true }));
      await this.compute(tx, a.schoolId, run.id, run.month, (await this.settings.get(a.schoolId)).workingDays, { staffId: slip.staffId, manual });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.payslip_adjusted', entityType: 'payslip', entityId: id, metadata: { adjustments: dto.adjustments.length } });
      return presentSlip(await tx.payslip.findUniqueOrThrow({ where: { id }, select: SLIP_SELECT }));
    });
  }

  @Post('runs/:id/finalise')
  @HttpCode(200)
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'Lock the payroll. Staff are told and can see their payslips.' })
  finalise(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const run = await this.draft(tx, id);
      // Re-read before locking so the slips match today's records.
      await this.compute(tx, a.schoolId, id, run.month, (await this.settings.get(a.schoolId)).workingDays);
      const slips = await tx.payslip.findMany({ where: { runId: id }, select: { id: true, netPaise: true, lines: true, staff: { select: { userId: true } } } });
      if (!slips.length) throw new BadRequestException('There is nobody to pay: set salaries first');
      await tx.payrollRun.update({ where: { id }, data: { status: 'FINALISED', finalisedAt: new Date(), finalisedById: a.userId } });
      // Library fines deducted here are settled: the library will not deduct them again.
      for (const s of slips) {
        const loanIds = (s.lines as unknown as PayLine[]).flatMap((l) => l.loanIds ?? []);
        if (loanIds.length) await tx.libraryLoan.updateMany({ where: { id: { in: loanIds }, payslipId: null }, data: { payslipId: s.id } });
        await this.notifications.notify(tx, a.schoolId, { userIds: [s.staff.userId], template: 'payroll.payslip', params: { month: monthLabel(run.month), net: formatInr(s.netPaise) }, link: `/payroll/payslips/${s.id}`, dedupeKey: `payslip:${s.id}` });
      }
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.run_finalised', entityType: 'payroll_run', entityId: id, metadata: { month: run.month, staff: slips.length } });
      return this.runDetail(tx, id);
    }, { timeoutMs: 60_000 });
  }

  @Post('runs/:id/pay')
  @HttpCode(200)
  @RequirePermissions('payroll:manage')
  @ApiOperation({ summary: 'Record that the salaries were paid' })
  pay(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayRunDto) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id } });
      if (!run) throw new NotFoundException('Payroll not found');
      if (run.status !== 'FINALISED') throw new ConflictException(run.status === 'PAID' ? 'This payroll is already paid' : 'Finalise the payroll before paying it');
      await tx.payrollRun.update({ where: { id }, data: { status: 'PAID', paidAt: new Date(), paymentReference: dto.reference ?? null } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.run_paid', entityType: 'payroll_run', entityId: id, metadata: { reference: dto.reference ?? null } });
      return this.runDetail(tx, id);
    });
  }

  @Delete('runs/:id')
  @HttpCode(204)
  @RequirePermissions('payroll:manage')
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'payroll:manage');
    await this.db.run(async (tx) => {
      const run = await this.draft(tx, id);
      await tx.payrollRun.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.run_deleted', entityType: 'payroll_run', entityId: id, metadata: { month: run.month } });
    });
  }

  @Get('runs/:id/bank-file')
  @RequirePermissions('payroll:manage')
  @Header('content-type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'CSV for the bank\'s bulk salary transfer (finalised payroll only)' })
  bankFile(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'payroll:manage');
    return this.db.run(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id } });
      if (!run) throw new NotFoundException('Payroll not found');
      if (run.status === 'DRAFT') throw new ConflictException('Finalise the payroll first');
      const slips = await tx.payslip.findMany({
        where: { runId: id, netPaise: { gt: 0 } },
        select: { netPaise: true, staff: { select: { employeeCode: true, user: { select: { fullName: true } }, salary: { select: { bankAccount: true, ifsc: true } } } } },
        orderBy: { staff: { employeeCode: 'asc' } },
      });
      const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const rows = slips.map((s) => [s.staff.employeeCode, s.staff.user.fullName, s.staff.salary?.bankAccount ?? '', s.staff.salary?.ifsc ?? '', (s.netPaise / 100).toFixed(2), `Salary ${run.month}`].map(cell).join(','));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'payroll.bank_file', entityType: 'payroll_run', entityId: id });
      return ['Employee code,Name,Account number,IFSC,Amount,Narration', ...rows].join('\n') + '\n';
    });
  }

  // ───────── Payslips ─────────
  @Get('payslips/mine')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Your own payslips (finalised months)' })
  mine(@CurrentSchoolActor() a: SchoolActor) {
    if (!a.staffId) throw new ForbiddenException('Only staff have payslips');
    return this.db.run(async (tx) => (await tx.payslip.findMany({ where: { staffId: a.staffId!, run: { status: { not: 'DRAFT' } } }, select: SLIP_SELECT, orderBy: { run: { month: 'desc' } } })).map(presentSlip));
  }

  @Get('payslips/:id')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'One payslip (your own once finalised, or anyone\'s for payroll staff)' })
  payslip(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const s = await tx.payslip.findUnique({ where: { id }, select: { ...SLIP_SELECT, staff: { select: { ...SLIP_SELECT.staff.select, salary: { select: { bankName: true, bankAccount: true, pan: true } } } } } });
      const all = this.scope.has(a, 'payroll:read', 'ALL');
      if (!s || (!all && (s.staff.id !== a.staffId || s.run.status === 'DRAFT'))) throw new NotFoundException('Payslip not found');
      const school = await tx.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { name: true, city: true } });
      const { salary, ...staff } = s.staff;
      return { ...presentSlip({ ...s, staff }), school, bank: salary ? { bankName: salary.bankName, account: maskAccount(salary.bankAccount), pan: salary.pan } : null };
    });
  }

  // ───────── Helpers ─────────
  private presentSalary(s: Prisma.StaffSalaryGetPayload<{ select: typeof SALARY_SELECT }>) {
    return { ...s, effectiveFrom: isoDate(s.effectiveFrom), lines: s.lines.map((l) => ({ ...l, percentOfBasic: l.percentOfBasic === null ? null : Number(l.percentOfBasic) })) };
  }

  private async draft(tx: Tx, id: string) {
    const run = await tx.payrollRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Payroll not found');
    if (run.status !== 'DRAFT') throw new ConflictException('This payroll is finalised and can no longer change');
    return run;
  }

  private async runDetail(tx: Tx, id: string) {
    const run = await tx.payrollRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Payroll not found');
    const [slips, missing] = [
      await tx.payslip.findMany({ where: { runId: id }, select: SLIP_SELECT, orderBy: { staff: { user: { fullName: 'asc' } } } }),
      await tx.staffProfile.findMany({ where: { isActive: true, salary: null }, select: { id: true, employeeCode: true, user: { select: { fullName: true } } } }),
    ];
    return { ...run, monthLabel: monthLabel(run.month), payslips: slips.map(presentSlip), withoutSalary: missing.map((m) => ({ staffId: m.id, employeeCode: m.employeeCode, name: m.user.fullName })) };
  }

  /**
   * (Re)computes payslips of a draft run for every active staff member with a
   * salary, or only `only.staffId`. Manual adjustments are kept unless `only.manual` replaces them.
   */
  private async compute(tx: Tx, schoolId: string, runId: string, month: string, workingDays: number[], only?: { staffId: string; manual: PayLine[] }) {
    const { start, end } = monthRange(month);
    const dates = workingDates(month, workingDays);
    const staff = await tx.staffProfile.findMany({
      where: { isActive: true, salary: { isNot: null }, ...(only ? { id: only.staffId } : {}) },
      select: {
        id: true, dateOfJoining: true,
        salary: { select: { basicPaise: true, lines: { orderBy: { sortOrder: 'asc' } } } },
        attendance: { where: { date: { gte: start, lte: end } }, select: { date: true, status: true } },
        leaveRequests: { where: { status: 'APPROVED', leaveType: { isPaid: false }, fromDate: { lte: end }, toDate: { gte: start } }, select: { fromDate: true, toDate: true, halfDay: true } },
        libraryLoans: { where: { returnedOn: { not: null, lte: end }, finePaise: { gt: 0 }, fineWaived: false, payslipId: null }, select: { id: true, finePaise: true } },
        payslips: { where: { runId }, select: { id: true, lines: true } },
      },
    });
    const keep = new Set(staff.map((s) => s.id));
    if (!only) await tx.payslip.deleteMany({ where: { runId, staffId: { notIn: [...keep] } } });
    for (const s of staff) {
      const lop = lossOfPay({ workingDates: dates, joiningDate: s.dateOfJoining, attendance: s.attendance, unpaidLeave: s.leaveRequests });
      const existing = s.payslips[0];
      const manual = only ? only.manual : ((existing?.lines as unknown as PayLine[] | undefined) ?? []).filter((l) => l.manual);
      const fines = s.libraryLoans.reduce((n, l) => n + l.finePaise, 0);
      const extra: PayLine[] = [...manual, ...(fines ? [{ kind: 'DEDUCTION' as const, name: 'Library fines', amountPaise: fines, loanIds: s.libraryLoans.map((l) => l.id) }] : [])];
      const pay = computePay({
        basicPaise: s.salary!.basicPaise, workingDays: lop.workingDays, paidDays: lop.paidDays, extra,
        lines: s.salary!.lines.map((l) => ({ kind: l.kind, name: l.name, amountPaise: l.amountPaise, percentOfBasic: l.percentOfBasic === null ? null : Number(l.percentOfBasic) })),
      });
      const data = {
        workingDays: lop.workingDays, paidDays: lop.paidDays, lopDays: lop.lopDays, lopDetail: lop.detail,
        grossPaise: pay.grossPaise, deductionsPaise: pay.deductionsPaise, netPaise: pay.netPaise, lines: pay.lines as unknown as Prisma.InputJsonValue,
      };
      if (existing) await tx.payslip.update({ where: { id: existing.id }, data });
      else await tx.payslip.create({ data: { schoolId, runId, staffId: s.id, ...data } });
    }
    const totals = await tx.payslip.aggregate({ where: { runId }, _sum: { grossPaise: true, deductionsPaise: true, netPaise: true }, _count: { _all: true } });
    await tx.payrollRun.update({
      where: { id: runId },
      data: { workingDays: dates.length, staffCount: totals._count._all, grossPaise: totals._sum.grossPaise ?? 0, deductionsPaise: totals._sum.deductionsPaise ?? 0, netPaise: totals._sum.netPaise ?? 0 },
    });
    return { staffCount: totals._count._all };
  }
}
