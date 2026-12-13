import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { loadConfig } from '../../config/env.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { RemindersService } from '../notifications/reminders.service.js';

export const MAINTENANCE_QUEUE = 'maintenance';
export const NOTIFICATIONS_QUEUE = 'notifications';

/** Sends the notification outbox (email, SMS, WhatsApp) and runs the morning reminders. */
@Processor(NOTIFICATIONS_QUEUE, { concurrency: 1 })
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);
  constructor(private readonly notifications: NotificationsService, private readonly reminders: RemindersService) { super(); }

  async process(job: Job) {
    if (job.name === 'dispatch') {
      const r = await this.notifications.dispatchAll();
      if (r.sent || r.failed || r.retried) this.logger.log(`Notifications: ${r.sent} sent, ${r.failed} failed, ${r.retried} to retry`);
      return r;
    }
    if (job.name === 'reminders') {
      const n = await this.reminders.runAll();
      this.logger.log(`Reminders: ${n} notifications`);
      return n;
    }
  }
}

@Processor(MAINTENANCE_QUEUE)
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);
  constructor(private readonly prisma: PrismaService) { super(); }

  async process(job: Job) {
    if (job.name === 'purge-sessions') {
      const rows = await this.prisma.$queryRaw<{ n: number }[]>`SELECT auth_purge_expired_sessions() AS n`;
      this.logger.log(`Purged ${rows[0]?.n ?? 0} expired sessions`);
      return rows[0]?.n ?? 0;
    }
  }
}

@Injectable()
export class MaintenanceScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(MAINTENANCE_QUEUE) private readonly queue: Queue, @InjectQueue(NOTIFICATIONS_QUEUE) private readonly notifications: Queue) {}
  async onApplicationBootstrap() {
    await this.queue.upsertJobScheduler('purge-sessions-hourly', { every: 60 * 60 * 1000 }, { name: 'purge-sessions' });
    await this.notifications.upsertJobScheduler('dispatch-outbox', { every: 15_000 }, { name: 'dispatch', opts: { attempts: 1, removeOnComplete: 10, removeOnFail: 50 } });
    // Fee and library reminders every morning at 9:00 India time.
    await this.notifications.upsertJobScheduler('reminders-daily', { pattern: '0 0 9 * * *', tz: 'Asia/Kolkata' }, { name: 'reminders' });
  }
}

/** BullMQ background processing: maintenance and the notification outbox. */
@Module({})
export class JobsModule {
  static register() {
    if (!loadConfig().enableJobs) return { module: JobsModule };
    const url = new URL(loadConfig().redisUrl);
    return {
      module: JobsModule,
      imports: [
        BullModule.forRoot({
          connection: { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, db: Number(url.pathname.slice(1) || 0) },
          defaultJobOptions: { removeOnComplete: 100, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 5_000 } },
        }),
        BullModule.registerQueue({ name: MAINTENANCE_QUEUE }, { name: NOTIFICATIONS_QUEUE }),
      ],
      providers: [MaintenanceProcessor, NotificationsProcessor, MaintenanceScheduler],
    };
  }
}
