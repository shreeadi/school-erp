import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { dateOnly } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CreateTransportTermDto, TransportTermQueryDto } from './dto.js';
import { FeesService } from './fees.service.js';

/**
 * Phase 7: transport fees. The office sets billing terms for the year
 * (e.g. two half-year terms); raising a term bills every student with a seat
 * at their stop's fee (or the route's). Payments go through the normal fee
 * desk and online checkout, like any other invoice.
 */
@ApiTags('Fees: transport')
@ApiCookieAuth()
@Controller('fees/transport-terms')
export class TransportFeesController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly fees: FeesService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Transport billing terms for a year, with how many invoices each raised and what they total' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: TransportTermQueryDto) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run(async (tx) => {
      const terms = await tx.transportFeeTerm.findMany({
        where: q.academicYearId ? { academicYearId: q.academicYearId } : { academicYear: { isCurrent: true } },
        orderBy: { dueDate: 'asc' },
        include: { academicYear: { select: { id: true, name: true } } },
      });
      const sums = await tx.feeInvoice.groupBy({
        by: ['transportTermId'], where: { transportTermId: { in: terms.map((t) => t.id) }, status: { not: 'CANCELLED' } },
        _count: { _all: true }, _sum: { netPaise: true, paidPaise: true },
      });
      const by = new Map(sums.map((s) => [s.transportTermId, s]));
      const year = terms[0]?.academicYearId ?? (await tx.academicYear.findFirst({ where: q.academicYearId ? { id: q.academicYearId } : { isCurrent: true }, select: { id: true } }))?.id;
      const seats = year ? await tx.transportAssignment.count({ where: { academicYearId: year } }) : 0;
      return {
        seats,
        terms: terms.map((t) => ({
          ...t, invoices: by.get(t.id)?._count._all ?? 0, billedPaise: by.get(t.id)?._sum.netPaise ?? 0, collectedPaise: by.get(t.id)?._sum.paidPaise ?? 0,
        })),
      };
    });
  }

  @Post()
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Add a transport billing term (name, due date, late fee)' })
  create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateTransportTermDto) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const year = await tx.academicYear.findFirst({ where: dto.academicYearId ? { id: dto.academicYearId } : { isCurrent: true } });
      if (!year) throw new NotFoundException('Academic year not found');
      const due = dateOnly(dto.dueDate);
      if (due < year.startDate || due > year.endDate) throw new BadRequestException(`The due date must fall within ${year.name}`);
      const t = await guardPrisma(tx.transportFeeTerm.create({
        data: { schoolId: a.schoolId, academicYearId: year.id, name: dto.name.trim(), dueDate: due, lateFeePaise: dto.lateFeePaise ?? 0, lateFeeGraceDays: dto.lateFeeGraceDays ?? 0 },
      }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.transport_term_created', entityType: 'transport_fee_term', entityId: t.id });
      return t;
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Remove a term that has not raised any invoices' })
  remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run(async (tx) => {
      const t = await tx.transportFeeTerm.findUnique({ where: { id }, include: { _count: { select: { invoices: true } } } });
      if (!t) throw new NotFoundException('Transport fee term not found');
      if (t._count.invoices) throw new ConflictException('Invoices have been raised for this term. Cancel them first.');
      await tx.transportFeeTerm.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'fees.transport_term_deleted', entityType: 'transport_fee_term', entityId: id, metadata: { name: t.name } });
    });
  }

  @Post(':id/generate')
  @RequirePermissions('fees:manage')
  @ApiOperation({ summary: 'Bill every student with a seat for this term. Safe to run again: students already billed are skipped.' })
  generate(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'fees:manage');
    return this.db.run((tx) => this.fees.generateTransportInvoices(tx, a.schoolId, id, a.userId), { timeoutMs: 120_000 });
  }
}
