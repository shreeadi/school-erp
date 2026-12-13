import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import { formatInr } from '../fees/fee-math.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { computePay, lossOfPay, monthLabel, monthRange, type PayLine, workingDates } from './payroll-math.js';

/**
 * Payroll rules that touch the database: building payslips for a run and
 * finalising it. Shared by the controller and the demo seed. Every method
 * runs inside the caller's tenant transaction.
 */
@Injectable()
export class PayrollService {
  constructor(private readonly notifications: NotificationsService) {}

  /**
   * (Re)computes payslips of a draft run for every active staff member with a
   * salary, or only `only.staffId`. Manual adjustments are kept unless `only.manual` replaces them.
   */
  async compute(tx: Tx, schoolId: string, runId: string, month: string, workingDays: number[], only?: { staffId: string; manual: PayLine[] }) {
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

  /**
   * Locks a draft run after recomputing it from today's records: settles staff
   * library fines deducted in it and tells each staff member their payslip is
   * ready. Returns how many staff were paid.
   */
  async finalise(tx: Tx, schoolId: string, run: { id: string; month: string }, actorUserId: string | null, workingDays?: number[]) {
    const days = workingDays ?? (await this.workingDays(tx, schoolId));
    await this.compute(tx, schoolId, run.id, run.month, days);
    const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { id: true, netPaise: true, lines: true, staff: { select: { userId: true } } } });
    if (!slips.length) throw new BadRequestException('There is nobody to pay: set salaries first');
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'FINALISED', finalisedAt: new Date(), finalisedById: actorUserId } });
    // Library fines deducted here are settled: the library will not deduct them again.
    for (const s of slips) {
      const loanIds = (s.lines as unknown as PayLine[]).flatMap((l) => l.loanIds ?? []);
      if (loanIds.length) await tx.libraryLoan.updateMany({ where: { id: { in: loanIds }, payslipId: null }, data: { payslipId: s.id } });
      await this.notifications.notify(tx, schoolId, {
        userIds: [s.staff.userId], template: 'payroll.payslip', params: { month: monthLabel(run.month), net: formatInr(s.netPaise) },
        link: `/payroll/payslips/${s.id}`, dedupeKey: `payslip:${s.id}`,
      });
    }
    return slips.length;
  }

  private async workingDays(tx: Tx, schoolId: string) {
    const school = await tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true } });
    const w = ((school.settings ?? {}) as Record<string, unknown>).workingDays;
    return Array.isArray(w) && w.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ? (w as number[]) : [1, 2, 3, 4, 5, 6];
  }
}
