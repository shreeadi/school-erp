import { Controller, Get, NotFoundException, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, isoDate } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { ReportQueryDto } from './dto.js';
import { balanceDue, lateFeeDue } from './fee-math.js';

const NO_CLASS = { id: 'none', name: 'No class', sortOrder: 9_999 };

/** Fee collection overview for the school office (fees:read, school-wide). */
@ApiTags('Fees: reports')
@ApiCookieAuth()
@Controller('fees/reports')
export class FeeReportsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService) {}

  @Get('summary')
  @RequirePermissions('fees:read')
  @ApiOperation({ summary: 'Billed, collected, outstanding and overdue for a year, by class and payment method, with the largest overdue balances' })
  summary(@CurrentSchoolActor() a: SchoolActor, @Query() q: ReportQueryDto) {
    this.scope.requireAll(a, 'fees:read');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const year = q.academicYearId ? await tx.academicYear.findUnique({ where: { id: q.academicYearId } }) : await tx.academicYear.findFirst({ where: { isCurrent: true } });
      if (!year) throw new NotFoundException('Academic year not found');
      const invoices = await tx.feeInvoice.findMany({
        where: { academicYearId: year.id, status: { not: 'CANCELLED' } },
        select: {
          id: true, dueDate: true, netPaise: true, discountPaise: true, paidPaise: true, status: true,
          lateFeeRulePaise: true, lateFeeGraceDays: true, lateFeeChargedPaise: true, lateFeeWaived: true,
          structure: { select: { grade: { select: { id: true, name: true, sortOrder: true } } } },
          student: {
            select: {
              id: true, firstName: true, lastName: true, admissionNumber: true,
              enrollments: { where: { academicYearId: year.id }, orderBy: { createdAt: 'desc' }, take: 1, select: { section: { select: { grade: { select: { id: true, name: true, sortOrder: true } } } } } },
            },
          },
        },
      });
      const payments = await tx.feePayment.findMany({
        where: { status: 'SUCCESS', invoice: { academicYearId: year.id } },
        select: { amountPaise: true, method: true, paidAt: true },
      });

      const byGrade = new Map<string, { gradeId: string; grade: string; sortOrder: number; billedPaise: number; collectedPaise: number; outstandingPaise: number; overduePaise: number; students: Set<string> }>();
      const byStudent = new Map<string, { student: Omit<(typeof invoices)[number]['student'], 'enrollments'>; grade: string; overduePaise: number; oldestDue: Date }>();
      let billed = 0; let discount = 0; let lateFees = 0; let outstanding = 0; let overdue = 0; let overdueInvoices = 0; let paidOnInvoices = 0;
      for (const inv of invoices) {
        const late = lateFeeDue(inv, today);
        const bal = balanceDue(inv, today);
        const isOverdue = bal > 0 && today > inv.dueDate;
        billed += inv.netPaise; discount += inv.discountPaise; lateFees += late; outstanding += bal; paidOnInvoices += inv.paidPaise;
        if (isOverdue) { overdue += bal; overdueInvoices++; }
        // Transport and library invoices have no structure: count them under the class the student is in that year.
        const g = inv.structure?.grade ?? inv.student.enrollments[0]?.section.grade ?? NO_CLASS;
        const row = byGrade.get(g.id) ?? { gradeId: g.id, grade: g.name, sortOrder: g.sortOrder, billedPaise: 0, collectedPaise: 0, outstandingPaise: 0, overduePaise: 0, students: new Set<string>() };
        row.billedPaise += inv.netPaise; row.collectedPaise += inv.paidPaise; row.outstandingPaise += bal; if (isOverdue) row.overduePaise += bal;
        row.students.add(inv.student.id);
        byGrade.set(g.id, row);
        if (isOverdue) {
          const { enrollments: _e, ...student } = inv.student;
          const s = byStudent.get(inv.student.id) ?? { student, grade: g.name, overduePaise: 0, oldestDue: inv.dueDate };
          s.overduePaise += bal;
          if (inv.dueDate < s.oldestDue) s.oldestDue = inv.dueDate;
          byStudent.set(inv.student.id, s);
        }
      }
      const collected = payments.reduce((n, p) => n + p.amountPaise, 0);
      const methods = new Map<string, number>();
      for (const p of payments) methods.set(p.method, (methods.get(p.method) ?? 0) + p.amountPaise);
      const daily = new Map<string, number>();
      const since = addDays(today, -29);
      for (const p of payments) {
        if (!p.paidAt || p.paidAt < since) continue;
        const d = isoDate(p.paidAt);
        daily.set(d, (daily.get(d) ?? 0) + p.amountPaise);
      }
      return {
        academicYear: { id: year.id, name: year.name }, date: isoDate(today),
        totals: {
          billedPaise: billed, discountPaise: discount, lateFeePaise: lateFees, collectedPaise: collected, outstandingPaise: outstanding,
          overduePaise: overdue, overdueInvoices, invoices: invoices.length,
          collectionRatePercent: billed + lateFees > 0 ? Math.round((paidOnInvoices / (billed + lateFees)) * 1000) / 10 : null,
        },
        byGrade: [...byGrade.values()].sort((x, y) => x.sortOrder - y.sortOrder).map(({ students, sortOrder: _s, ...r }) => ({ ...r, students: students.size })),
        byMethod: [...methods].map(([method, amountPaise]) => ({ method, amountPaise })).sort((x, y) => y.amountPaise - x.amountPaise),
        last30Days: [...daily].sort(([x], [y]) => x.localeCompare(y)).map(([date, amountPaise]) => ({ date, amountPaise })),
        topOverdue: [...byStudent.values()].sort((x, y) => y.overduePaise - x.overduePaise).slice(0, 20)
          .map((s) => ({ student: s.student, grade: s.grade, overduePaise: s.overduePaise, oldestDueDate: isoDate(s.oldestDue), daysOverdue: Math.round((today.getTime() - s.oldestDue.getTime()) / 86_400_000) })),
      };
    });
  }
}
