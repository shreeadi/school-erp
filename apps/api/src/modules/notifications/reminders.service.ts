import { Injectable } from '@nestjs/common';
import { addDays, isoDate } from '../../common/dates.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { balanceDue, formatInr } from '../fees/fee-math.js';
import { libraryFine } from '../library/library-math.js';
import { NotificationsService } from './notifications.service.js';

/** Monday of the week a date falls in, so "overdue" reminders repeat at most once a week. */
export function weekKey(d: Date): string {
  const day = d.getUTCDay() || 7;
  return isoDate(addDays(d, 1 - day));
}

/**
 * Daily reminders: fees falling due soon or overdue (to guardians) and library
 * books due soon or overdue (to the borrower, and a student's guardians).
 * Every reminder has a dedupe key, so running this twice a day sends nothing new.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly settings: SchoolSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  async runAll() {
    const schools = await this.prisma.school.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    let total = 0;
    for (const s of schools) total += (await this.runSchool(s.id)).notifications;
    return total;
  }

  async runSchool(schoolId: string): Promise<{ notifications: number; fees: number; library: number }> {
    const today = await this.settings.today(schoolId);
    const lib = await this.settings.library(schoolId);
    return this.db.runFor(schoolId, async (tx) => {
      const s = await this.notifications.settings(tx, schoolId);
      if (!s.reminders.enabled) return { notifications: 0, fees: 0, library: 0 };
      let notifications = 0; let fees = 0; let library = 0;
      const week = weekKey(today);

      // Fees: due within the window, or overdue (weekly).
      const invoices = await tx.feeInvoice.findMany({
        where: { status: { in: ['DUE', 'PARTIAL'] }, dueDate: { lte: addDays(today, s.reminders.feeDaysBefore) }, student: { status: 'ACTIVE' } },
        select: {
          id: true, studentId: true, title: true, dueDate: true, netPaise: true, paidPaise: true, status: true,
          lateFeeRulePaise: true, lateFeeGraceDays: true, lateFeeChargedPaise: true, lateFeeWaived: true,
        },
        take: 5000,
      });
      for (const inv of invoices) {
        const bal = balanceDue(inv, today);
        if (bal <= 0) continue;
        const overdue = inv.dueDate < today;
        fees++;
        notifications += await this.notifications.notifyFamilies(tx, schoolId, [inv.studentId], {
          template: overdue ? 'fees.overdue' : 'fees.due_soon',
          params: { amount: formatInr(bal), invoice: inv.title, due: inv.dueDate },
          link: '/fees',
          dedupe: () => (overdue ? `fee-overdue:${inv.id}:${week}` : `fee-due:${inv.id}`),
        });
      }

      // Library: open loans due within the window, or overdue (weekly).
      const loans = await tx.libraryLoan.findMany({
        where: { returnedOn: null, dueOn: { lte: addDays(today, s.reminders.libraryDaysBefore) } },
        select: {
          id: true, dueOn: true, studentId: true,
          copy: { select: { book: { select: { title: true } } } },
          student: { select: { firstName: true, lastName: true, status: true } },
          staff: { select: { userId: true, user: { select: { fullName: true } } } },
        },
        take: 5000,
      });
      for (const l of loans) {
        const overdue = l.dueOn < today;
        const params = { book: l.copy.book.title, due: l.dueOn, fine: formatInr(libraryFine(l.dueOn, today, lib.finePerDayPaise, lib.fineCapPaise)) };
        const template = overdue ? 'library.overdue' as const : 'library.due_soon' as const;
        const key = overdue ? `lib-overdue:${l.id}:${week}` : `lib-due:${l.id}`;
        library++;
        if (l.studentId && l.student?.status === 'ACTIVE') {
          notifications += await this.notifications.notifyFamilies(tx, schoolId, [l.studentId], {
            template, students: true, link: '/library', dedupe: () => key,
            params: { ...params, borrower: [l.student.firstName, l.student.lastName].filter(Boolean).join(' ') },
          });
        } else if (l.staff) {
          notifications += await this.notifications.notify(tx, schoolId, { userIds: [l.staff.userId], template, params: { ...params, borrower: l.staff.user.fullName }, link: '/library', dedupeKey: key });
        }
      }
      return { notifications, fees, library };
    }, { timeoutMs: 120_000 });
  }
}
