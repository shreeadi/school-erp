import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { dateOnly } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  ConcessionQueryDto, CreateConcessionDto, CreateFeeHeadDto, CreateFeeStructureDto, FeeStructureBodyDto, StructureQueryDto, UpdateFeeHeadDto,
} from './dto.js';
import { FeesService } from './fees.service.js';

const STRUCTURE_INCLUDE = {
  grade: { select: { id: true, name: true } },
  academicYear: { select: { id: true, name: true } },
  installments: {
    orderBy: { sortOrder: 'asc' },
    select: { id: true, name: true, dueDate: true, sortOrder: true, lines: { select: { id: true, amountPaise: true, feeHead: { select: { id: true, name: true, code: true } } } } },
  },
  _count: { select: { invoices: true } },
} satisfies Prisma.FeeStructureInclude;

type StructureRow = Prisma.FeeStructureGetPayload<{ include: typeof STRUCTURE_INCLUDE }>;
function presentStructure(s: StructureRow) {
  const installments = s.installments.map((i) => ({ ...i, totalPaise: i.lines.reduce((n, l) => n + l.amountPaise, 0) }));
  return { ...s, installments, totalPaise: installments.reduce((n, i) => n + i.totalPaise, 0), invoiceCount: s._count.invoices };
}

/**
 * Fee configuration for the school office: fee heads, class fee structures
 * with installments, invoice generation, and per-student concessions.
 * Reading needs fees:read (school-wide); changes need fees:manage.
 */
@ApiTags('Fees: setup')
@ApiCookieAuth()
@Controller('fees')
export class FeeSetupController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly fees: FeesService, private readonly audit: AuditService) {}

  // ───────── Fee heads ─────────
  @Get('heads')
  @RequirePermissions('fees:read')
  heads(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run((tx) => tx.feeHead.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }));
  }

  @Post('heads')
  @RequirePermissions('fees:manage')
  createHead(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateFeeHeadDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const h = await guardPrisma(tx.feeHead.create({ data: { schoolId: a.schoolId, name: dto.name, code: dto.code.toUpperCase(), description: dto.description } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.head_created', entityType: 'fee_head', entityId: h.id });
      return h;
    });
  }

  @Patch('heads/:id')
  @RequirePermissions('fees:manage')
  updateHead(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFeeHeadDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const h = await guardPrisma(tx.feeHead.update({ where: { id }, data: dto }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.head_updated', entityType: 'fee_head', entityId: id, metadata: { ...dto } });
      return h;
    });
  }

  // ───────── Fee structures ─────────
  @Get('structures')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Fee structures for a year (default: current), with totals and how many invoices each has raised' })
  structures(@CurrentSchoolActor() a: SchoolActor, @Query() q: StructureQueryDto) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run(async (tx) => {
      const rows = await tx.feeStructure.findMany({
        where: { ...(q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } }), ...(q.gradeId ? { gradeId: q.gradeId } : {}) },
        include: STRUCTURE_INCLUDE, orderBy: [{ grade: { sortOrder: 'asc' } }, { name: 'asc' }],
      });
      return rows.map(presentStructure);
    });
  }

  @Get('structures/:id')
  @RequirePermissions('fees:read')
  structure(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run(async (tx) => {
      const s = await tx.feeStructure.findUnique({ where: { id }, include: STRUCTURE_INCLUDE });
      if (!s) throw new NotFoundException('Fee structure not found');
      return presentStructure(s);
    });
  }

  /** Checks installments against the year and the fee heads, then writes them. */
  private async writeInstallments(tx: Tx, schoolId: string, structureId: string, year: { startDate: Date; endDate: Date; name: string }, dto: FeeStructureBodyDto) {
    const headIds = [...new Set(dto.installments.flatMap((i) => i.lines.map((l) => l.feeHeadId)))];
    const heads = await tx.feeHead.findMany({ where: { id: { in: headIds } } });
    if (heads.length !== headIds.length) throw new BadRequestException('Unknown fee head');
    if (heads.some((h) => !h.isActive)) throw new BadRequestException('A fee head in this structure is switched off');
    const names = new Set<string>();
    for (const inst of dto.installments) {
      const due = dateOnly(inst.dueDate);
      if (due < year.startDate || due > year.endDate) throw new BadRequestException(`${inst.name}: the due date must fall within ${year.name}`);
      if (names.has(inst.name.trim().toLowerCase())) throw new BadRequestException(`Two installments are called ${inst.name}`);
      names.add(inst.name.trim().toLowerCase());
      if (new Set(inst.lines.map((l) => l.feeHeadId)).size !== inst.lines.length) throw new BadRequestException(`${inst.name}: list each fee head once`);
    }
    const sorted = [...dto.installments].sort((x, y) => x.dueDate.localeCompare(y.dueDate));
    for (const [i, inst] of sorted.entries()) {
      await tx.feeInstallment.create({
        data: {
          schoolId, structureId, name: inst.name.trim(), dueDate: dateOnly(inst.dueDate), sortOrder: i,
          lines: { createMany: { data: inst.lines.map((l) => ({ feeHeadId: l.feeHeadId, amountPaise: l.amountPaise })) } }, // school_id comes from the parent
        },
      });
    }
  }

  @Post('structures')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Create a class fee structure with installments. Amounts are in paise.' })
  createStructure(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateFeeStructureDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const [year, grade] = [await tx.academicYear.findUnique({ where: { id: dto.academicYearId } }), await tx.grade.findUnique({ where: { id: dto.gradeId } })];
      if (!year || !grade) throw new NotFoundException('Academic year or class not found');
      const s = await guardPrisma(tx.feeStructure.create({
        data: { schoolId: a.schoolId, academicYearId: year.id, gradeId: grade.id, name: dto.name.trim(), lateFeePaise: dto.lateFeePaise ?? 0, lateFeeGraceDays: dto.lateFeeGraceDays ?? 0 },
      }));
      await this.writeInstallments(tx, a.schoolId, s.id, year, dto);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.structure_created', entityType: 'fee_structure', entityId: s.id, metadata: { gradeId: grade.id, academicYearId: year.id } });
      return presentStructure(await tx.feeStructure.findUniqueOrThrow({ where: { id: s.id }, include: STRUCTURE_INCLUDE }));
    }, { timeoutMs: 30_000 });
  }

  @Put('structures/:id')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Replace a structure\'s name, late fee and installments. Only before any invoice is raised from it.' })
  replaceStructure(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FeeStructureBodyDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const s = await tx.feeStructure.findUnique({ where: { id }, include: { academicYear: true, _count: { select: { invoices: true } } } });
      if (!s) throw new NotFoundException('Fee structure not found');
      if (s._count.invoices) throw new ConflictException('Invoices have been raised from this structure. Cancel them, or create a new structure.');
      await guardPrisma(tx.feeStructure.update({ where: { id }, data: { name: dto.name.trim(), lateFeePaise: dto.lateFeePaise ?? 0, lateFeeGraceDays: dto.lateFeeGraceDays ?? 0 } }));
      await tx.feeInstallment.deleteMany({ where: { structureId: id } });
      await this.writeInstallments(tx, a.schoolId, id, s.academicYear, dto);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.structure_updated', entityType: 'fee_structure', entityId: id });
      return presentStructure(await tx.feeStructure.findUniqueOrThrow({ where: { id }, include: STRUCTURE_INCLUDE }));
    }, { timeoutMs: 30_000 });
  }

  @Delete('structures/:id')
  @HttpCode(204)
  @RequirePermissions('fees:manage')
  async deleteStructure(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    await this.db.run(async (tx) => {
      const s = await tx.feeStructure.findUnique({ where: { id }, include: { _count: { select: { invoices: true } } } });
      if (!s) throw new NotFoundException('Fee structure not found');
      if (s._count.invoices) throw new ConflictException('Invoices have been raised from this structure');
      await tx.feeStructure.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.structure_deleted', entityType: 'fee_structure', entityId: id, metadata: { name: s.name } });
    });
  }

  @Post('structures/:id/generate')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Raise invoices for every student in the class. Safe to run again: existing invoices are skipped.' })
  generate(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run((tx) => this.fees.generateInvoices(tx, a.schoolId, id), { timeoutMs: 120_000 });
  }

  // ───────── Concessions ─────────
  @Get('concessions')
  @RequirePermissions('fees:read')
  concessions(@CurrentSchoolActor() a: SchoolActor, @Query() q: ConcessionQueryDto) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run((tx) => tx.feeConcession.findMany({
      where: { revokedAt: null, ...(q.studentId ? { studentId: q.studentId } : {}), ...(q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } }) },
      orderBy: { createdAt: 'desc' }, take: 500,
      select: {
        id: true, type: true, value: true, reason: true, createdAt: true, academicYearId: true,
        feeHead: { select: { id: true, name: true } }, grantedBy: { select: { id: true, fullName: true } },
        student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
      },
    }));
  }

  @Post('concessions')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Grant a concession. Unpaid invoices for the year are re-priced at once.' })
  grant(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateConcessionDto) {
    this.scope.requireAll(a, 'fees:manage');
    if (dto.type === 'PERCENT' && dto.value > 100) throw new BadRequestException('A percentage concession can be at most 100');
    return this.db.run(async (tx) => {
      const student = await tx.student.findUnique({ where: { id: dto.studentId } });
      if (!student) throw new NotFoundException('Student not found');
      const year = dto.academicYearId ? await tx.academicYear.findUnique({ where: { id: dto.academicYearId } }) : await tx.academicYear.findFirst({ where: { isCurrent: true } });
      if (!year) throw new BadRequestException('Academic year not found');
      if (dto.feeHeadId && !(await tx.feeHead.count({ where: { id: dto.feeHeadId } }))) throw new BadRequestException('Unknown fee head');
      const c = await tx.feeConcession.create({
        data: { schoolId: a.schoolId, studentId: dto.studentId, academicYearId: year.id, feeHeadId: dto.feeHeadId ?? null, type: dto.type, value: dto.value, reason: dto.reason, grantedById: a.userId },
      });
      const repriced = await this.fees.repriceStudent(tx, dto.studentId, year.id);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.concession_granted', entityType: 'fee_concession', entityId: c.id, metadata: { studentId: dto.studentId, type: dto.type, value: dto.value, repriced } });
      return { ...c, repricedInvoices: repriced };
    });
  }

  @Delete('concessions/:id')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Revoke a concession. Unpaid invoices for the year are re-priced at once.' })
  revoke(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const c = await tx.feeConcession.findUnique({ where: { id } });
      if (!c || c.revokedAt) throw new NotFoundException('Concession not found');
      await tx.feeConcession.update({ where: { id }, data: { revokedAt: new Date() } });
      const repriced = await this.fees.repriceStudent(tx, c.studentId, c.academicYearId);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.concession_revoked', entityType: 'fee_concession', entityId: id, metadata: { studentId: c.studentId, repriced } });
      return { revoked: true, repricedInvoices: repriced };
    });
  }
}
