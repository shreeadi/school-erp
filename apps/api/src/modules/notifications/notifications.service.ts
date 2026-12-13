import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { ChannelSenders, PermanentSendError } from './channels.js';
import { CHANNELS, parseNotificationSettings, render, toE164, toLocale, type Channel, type NotificationSettings, type Params, type TemplateKey } from './templates.js';

export interface NotifyInput {
  userIds: string[];
  template: TemplateKey;
  params: Params;
  /** Per-user parameters (e.g. the child's name for each parent), merged over `params`. */
  paramsFor?: (userId: string) => Params;
  link?: string | null;
  /** Makes the notification once-only per user for this key. */
  dedupeKey?: string;
  /** Do not notify these users (usually the person who caused the event). */
  except?: string | null;
}

export const MAX_ATTEMPTS = 4;

/** Wait before retry n (1-based): 1, 5, 30 minutes. */
export function retryDelayMs(attempt: number) {
  return [60_000, 300_000, 1_800_000][Math.min(attempt - 1, 2)];
}

/**
 * Writes notifications for an event and queues their email, SMS and WhatsApp
 * copies (the outbox), inside the caller's transaction: if the event rolls
 * back, so do its messages. The dispatcher sends the outbox afterwards.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  constructor(private readonly prisma: PrismaService, private readonly db: TenantDb, private readonly senders: ChannelSenders) {}

  async settings(tx: Tx, schoolId: string): Promise<NotificationSettings & { locale: string }> {
    const school = await tx.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true, locale: true } });
    return { ...parseNotificationSettings(((school.settings ?? {}) as Record<string, unknown>).notifications), locale: school.locale };
  }

  async notify(tx: Tx, schoolId: string, n: NotifyInput): Promise<number> {
    const ids = [...new Set(n.userIds)].filter((id) => id !== n.except);
    if (!ids.length) return 0;
    const s = await this.settings(tx, schoolId);
    const users = await tx.user.findMany({
      where: { id: { in: ids }, status: 'ACTIVE' },
      select: { id: true, email: true, phone: true, locale: true, guardian: { select: { phone: true, email: true } }, notificationPreference: { select: { optOut: true } } },
    });
    if (!users.length) return 0;
    const rendered = users.map((u) => ({ u, msg: render(n.template, toLocale(u.locale ?? s.locale), { ...n.params, ...(n.paramsFor?.(u.id) ?? {}) }) }));
    const created = await tx.notification.createManyAndReturn({
      data: rendered.map(({ u, msg }) => ({ schoolId, userId: u.id, category: msg.category, title: msg.title, body: msg.body, link: n.link ?? null, dedupeKey: n.dedupeKey ?? null })),
      skipDuplicates: true,
      select: { id: true, userId: true, category: true },
    });
    const byUser = new Map(users.map((u) => [u.id, u]));
    const deliveries: Prisma.NotificationDeliveryCreateManyInput[] = [];
    for (const row of created) {
      const u = byUser.get(row.userId)!;
      const optOut = new Set(u.notificationPreference?.optOut ?? []);
      for (const channel of s.routing[row.category as keyof typeof s.routing] ?? []) {
        if (!s.channels[channel] || !this.senders.available(channel) || optOut.has(`${row.category}:${channel}`)) continue;
        const to = this.address(channel, u);
        if (to) deliveries.push({ schoolId, notificationId: row.id, channel, recipient: to });
      }
    }
    if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries });
    return created.length;
  }

  private address(channel: Channel, u: { email: string; phone: string | null; guardian: { phone: string; email: string | null } | null }): string | null {
    if (channel === 'EMAIL') {
      const e = u.email || u.guardian?.email || '';
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
    }
    return toE164(u.phone ?? u.guardian?.phone);
  }

  // ───────── Recipients ─────────

  /** Portal accounts of the guardians of these students. */
  async guardianUsers(tx: Tx, studentIds: string[]): Promise<{ userId: string; studentId: string }[]> {
    if (!studentIds.length) return [];
    const rows = await tx.studentGuardian.findMany({
      where: { studentId: { in: studentIds }, guardian: { userId: { not: null } } },
      select: { studentId: true, guardian: { select: { userId: true } } },
    });
    return rows.map((r) => ({ userId: r.guardian.userId!, studentId: r.studentId }));
  }

  /** The students' own portal accounts. */
  async studentUsers(tx: Tx, studentIds: string[]): Promise<{ userId: string; studentId: string }[]> {
    if (!studentIds.length) return [];
    const rows = await tx.student.findMany({ where: { id: { in: studentIds }, userId: { not: null } }, select: { id: true, userId: true } });
    return rows.map((r) => ({ userId: r.userId!, studentId: r.id }));
  }

  /** Students (and/or guardians) of students actively enrolled this year, optionally only in some classes or sections. */
  async familyUsers(tx: Tx, opts: { gradeIds?: string[]; sectionIds?: string[]; students: boolean; guardians: boolean }) {
    const narrow = opts.gradeIds?.length || opts.sectionIds?.length;
    const enrolled = await tx.enrollment.findMany({
      where: {
        status: 'ACTIVE', academicYear: { isCurrent: true }, student: { status: 'ACTIVE' },
        ...(narrow ? { OR: [...(opts.sectionIds?.length ? [{ sectionId: { in: opts.sectionIds } }] : []), ...(opts.gradeIds?.length ? [{ section: { gradeId: { in: opts.gradeIds } } }] : [])] } : {}),
      },
      select: { studentId: true },
    });
    const ids = enrolled.map((e) => e.studentId);
    return [...(opts.students ? await this.studentUsers(tx, ids) : []), ...(opts.guardians ? await this.guardianUsers(tx, ids) : [])];
  }

  async staffUsers(tx: Tx): Promise<string[]> {
    return (await tx.staffProfile.findMany({ where: { isActive: true }, select: { userId: true } })).map((s) => s.userId);
  }

  /** Display name of students by id. */
  async studentNames(tx: Tx, studentIds: string[]): Promise<Map<string, string>> {
    const rows = await tx.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((r) => [r.id, [r.firstName, r.lastName].filter(Boolean).join(' ')]));
  }

  /**
   * Notifies each family member about their own child: guardians (and, with
   * `students`, the student) get one message per child with that child's name.
   */
  async notifyFamilies(tx: Tx, schoolId: string, studentIds: string[], opts: { template: TemplateKey; params: Params; students?: boolean; link?: string; dedupe?: (studentId: string) => string; except?: string | null; extra?: (studentId: string) => Params }) {
    const names = await this.studentNames(tx, studentIds);
    const recipients = [...(opts.students ? await this.studentUsers(tx, studentIds) : []), ...(await this.guardianUsers(tx, studentIds))];
    const byStudent = new Map<string, string[]>();
    for (const r of recipients) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), r.userId]);
    let sent = 0;
    for (const [studentId, userIds] of byStudent) {
      sent += await this.notify(tx, schoolId, {
        userIds, template: opts.template, params: { ...opts.params, student: names.get(studentId) ?? '', ...(opts.extra?.(studentId) ?? {}) },
        link: opts.link, dedupeKey: opts.dedupe?.(studentId), except: opts.except,
      });
    }
    return sent;
  }

  // ───────── Dispatcher (the outbox) ─────────

  /** Sends what is queued for one school. Safe to run from several workers at once (rows are claimed with SKIP LOCKED). */
  async dispatchSchool(schoolId: string, limit = 100): Promise<{ sent: number; failed: number; retried: number }> {
    const claimed = await this.db.runFor(schoolId, async (tx) => {
      // A claim older than 10 minutes belongs to a worker that died: put it back.
      await tx.$executeRaw`UPDATE notification_deliveries SET status = 'QUEUED' WHERE status = 'SENDING' AND updated_at < now() - interval '10 minutes'`;
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE notification_deliveries SET status = 'SENDING', attempts = attempts + 1, updated_at = now()
        WHERE id IN (
          SELECT id FROM notification_deliveries WHERE status = 'QUEUED' AND next_attempt_at <= now()
          ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
        RETURNING id`;
      if (!rows.length) return [];
      return tx.notificationDelivery.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        select: { id: true, channel: true, recipient: true, attempts: true, notification: { select: { title: true, body: true, link: true } } },
      });
    });
    let sent = 0; let failed = 0; let retried = 0;
    for (const d of claimed) {
      try {
        const r = await this.senders.send(d.channel, d.recipient, { title: d.notification.title, body: d.notification.body, url: this.senders.url(d.notification.link) });
        await this.db.runFor(schoolId, (tx) => tx.notificationDelivery.update({ where: { id: d.id }, data: { status: 'SENT', provider: r.provider, providerMessageId: r.messageId, sentAt: new Date(), error: null } }));
        sent++;
      } catch (e) {
        const permanent = e instanceof PermanentSendError || d.attempts >= MAX_ATTEMPTS;
        const error = (e as Error).message.slice(0, 500);
        await this.db.runFor(schoolId, (tx) => tx.notificationDelivery.update({
          where: { id: d.id },
          data: permanent
            ? { status: 'FAILED', error }
            : { status: 'QUEUED', error, nextAttemptAt: new Date(Date.now() + retryDelayMs(d.attempts)) },
        }));
        if (permanent) failed++; else retried++;
        this.logger.warn(`${d.channel} to ${d.recipient} ${permanent ? 'failed' : 'will be retried'}: ${error}`);
      }
    }
    return { sent, failed, retried };
  }

  /** Every active school's outbox (the background job). */
  async dispatchAll() {
    const schools = await this.prisma.school.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    const total = { sent: 0, failed: 0, retried: 0 };
    for (const s of schools) {
      const r = await this.dispatchSchool(s.id);
      total.sent += r.sent; total.failed += r.failed; total.retried += r.retried;
    }
    return total;
  }

  channelStatus() {
    return CHANNELS.map((c) => ({ channel: c, driver: this.senders.driver(c), available: this.senders.available(c) }));
  }
}
