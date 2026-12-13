import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from './notifications.service.js';
import { RemindersService } from './reminders.service.js';
import { CATEGORIES, CHANNELS, LOCALES, parseNotificationSettings, type Category, type Channel } from './templates.js';

class InboxQueryDto {
  @ApiPropertyOptional({ description: 'Only unread' }) @IsOptional() @IsIn(['true', 'false']) unread?: 'true' | 'false';
  @ApiPropertyOptional({ enum: CATEGORIES }) @IsOptional() @IsEnum(CATEGORIES) category?: Category;
  @ApiPropertyOptional({ default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ description: 'Older than this time (ISO), for the next page' }) @IsOptional() @IsString() before?: string;
}

class PreferencesDto {
  @ApiPropertyOptional({ description: 'Channels turned off, as "CATEGORY:CHANNEL" (e.g. "HOMEWORK:EMAIL")', type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(64) @Matches(new RegExp(`^(${CATEGORIES.join('|')}):(${CHANNELS.join('|')})$`), { each: true }) optOut?: string[];
  @ApiPropertyOptional({ enum: LOCALES, nullable: true, description: 'Language for the app and messages; null follows the school' })
  @IsOptional() @IsIn([...LOCALES, null]) locale?: string | null;
}

class ChannelsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() EMAIL?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() SMS?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() WHATSAPP?: boolean;
}

class RemindersDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ description: 'Remind about fees this many days before the due date' }) @IsOptional() @IsInt() @Min(0) @Max(30) feeDaysBefore?: number;
  @ApiPropertyOptional({ description: 'Remind about library books this many days before they are due' }) @IsOptional() @IsInt() @Min(0) @Max(30) libraryDaysBefore?: number;
}

class SettingsDto {
  @ApiPropertyOptional({ type: ChannelsDto }) @IsOptional() @ValidateNested() @Type(() => ChannelsDto) channels?: ChannelsDto;
  @ApiPropertyOptional({ description: 'Category → outbound channels, e.g. { "ATTENDANCE": ["SMS", "WHATSAPP"] }' }) @IsOptional() @IsObject() routing?: Record<string, string[]>;
  @ApiPropertyOptional({ type: RemindersDto }) @IsOptional() @ValidateNested() @Type(() => RemindersDto) reminders?: RemindersDto;
}

class DeliveryQueryDto {
  @ApiPropertyOptional({ enum: ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED'] }) @IsOptional() @IsIn(['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED']) status?: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  @ApiPropertyOptional({ enum: CHANNELS }) @IsOptional() @IsIn(CHANNELS) channel?: Channel;
  @ApiPropertyOptional({ default: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

class TestDto {
  @ApiProperty({ description: 'Send now instead of waiting for the background job' }) @IsOptional() @IsBoolean() sendNow?: boolean;
}

@ApiTags('Notifications')
@ApiCookieAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly svc: NotificationsService, private readonly reminders: RemindersService, private readonly audit: AuditService) {}

  // ───────── Everyone: own inbox ─────────
  @Get()
  @ApiOperation({ summary: 'Your notifications, newest first, with the unread count' })
  inbox(@CurrentSchoolActor() a: SchoolActor, @Query() q: InboxQueryDto) {
    return this.db.run(async (tx) => {
      const where: Prisma.NotificationWhereInput = {
        userId: a.userId,
        ...(q.unread === 'true' ? { readAt: null } : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}),
      };
      const [items, unread] = [
        await tx.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: q.limit ?? 30, select: { id: true, category: true, title: true, body: true, link: true, readAt: true, createdAt: true } }),
        await tx.notification.count({ where: { userId: a.userId, readAt: null } }),
      ];
      return { items, unread };
    });
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'How many of your notifications are unread (for the bell)' })
  unread(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run(async (tx) => ({ unread: await tx.notification.count({ where: { userId: a.userId, readAt: null } }) }));
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all your notifications read' })
  readAll(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run(async (tx) => ({ updated: (await tx.notification.updateMany({ where: { userId: a.userId, readAt: null }, data: { readAt: new Date() } })).count }));
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark one of your notifications read' })
  read(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      const { count } = await tx.notification.updateMany({ where: { id, userId: a.userId }, data: { readAt: new Date() } });
      if (!count) throw new NotFoundException('Notification not found');
      return { id, read: true };
    });
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Your language and the channels you get each kind of message on' })
  preferences(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run(async (tx) => {
      const s = await this.svc.settings(tx, a.schoolId);
      const [user, pref] = [
        await tx.user.findUniqueOrThrow({ where: { id: a.userId }, select: { locale: true, email: true, phone: true, guardian: { select: { phone: true } } } }),
        await tx.notificationPreference.findUnique({ where: { userId: a.userId } }),
      ];
      const optOut = new Set(pref?.optOut ?? []);
      const status = this.svc.channelStatus();
      return {
        locale: user.locale, schoolLocale: s.locale,
        contact: { email: user.email, phone: user.phone ?? user.guardian?.phone ?? null },
        categories: CATEGORIES.filter((c) => c !== 'SYSTEM').map((c) => ({
          category: c,
          channels: s.routing[c].filter((ch) => s.channels[ch] && status.find((x) => x.channel === ch)?.available).map((ch) => ({ channel: ch, enabled: !optOut.has(`${c}:${ch}`) })),
        })),
      };
    });
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Change your language or turn channels off per kind of message (the in-app inbox always gets everything)' })
  savePreferences(@CurrentSchoolActor() a: SchoolActor, @Body() dto: PreferencesDto) {
    return this.db.run(async (tx) => {
      if (dto.locale !== undefined) await tx.user.update({ where: { id: a.userId }, data: { locale: dto.locale } });
      if (dto.optOut) {
        const optOut = [...new Set(dto.optOut)].sort();
        await tx.notificationPreference.upsert({ where: { userId: a.userId }, create: { schoolId: a.schoolId, userId: a.userId, optOut }, update: { optOut } });
      }
      return { saved: true };
    });
  }

  // ───────── School office ─────────
  @Get('settings')
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'The school\'s channels, routing per category, reminders, and which providers the server has' })
  getSettings(@CurrentSchoolActor() a: SchoolActor) {
    this.requireAll(a);
    return this.db.run(async (tx) => {
      const { locale: _l, ...s } = await this.svc.settings(tx, a.schoolId);
      const since = new Date(Date.now() - 7 * 86_400_000);
      const counts = await tx.notificationDelivery.groupBy({ by: ['channel', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true } });
      return { ...s, providers: this.svc.channelStatus(), last7Days: counts.map((c) => ({ channel: c.channel, status: c.status, count: c._count._all })) };
    });
  }

  @Put('settings')
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'Turn channels on or off, route categories to channels and set reminders' })
  saveSettings(@CurrentSchoolActor() a: SchoolActor, @Body() dto: SettingsDto) {
    this.requireAll(a);
    if (dto.routing) {
      for (const [k, v] of Object.entries(dto.routing)) {
        if (!(CATEGORIES as readonly string[]).includes(k)) throw new BadRequestException(`Unknown category ${k}`);
        if (!Array.isArray(v) || v.some((c) => !(CHANNELS as readonly string[]).includes(c))) throw new BadRequestException(`Channels for ${k} must be some of ${CHANNELS.join(', ')}`);
      }
    }
    return this.db.run(async (tx) => {
      const school = await tx.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { settings: true } });
      const all = (school.settings ?? {}) as Record<string, any>;
      const cur = parseNotificationSettings(all.notifications);
      const next = {
        channels: { ...cur.channels, ...(dto.channels ?? {}) },
        routing: { ...cur.routing, ...(dto.routing ?? {}) },
        reminders: { ...cur.reminders, ...(dto.reminders ?? {}) },
      };
      await tx.school.update({ where: { id: a.schoolId }, data: { settings: { ...all, notifications: next } } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'notifications.settings_changed', entityType: 'school', entityId: a.schoolId, metadata: { channels: next.channels } });
      return parseNotificationSettings(next);
    });
  }

  @Get('deliveries')
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'The delivery log: every email, SMS and WhatsApp message with its status' })
  deliveries(@CurrentSchoolActor() a: SchoolActor, @Query() q: DeliveryQueryDto) {
    this.requireAll(a);
    return this.db.run((tx) => tx.notificationDelivery.findMany({
      where: { ...(q.status ? { status: q.status } : {}), ...(q.channel ? { channel: q.channel } : {}) },
      orderBy: { createdAt: 'desc' }, take: q.limit ?? 50,
      select: {
        id: true, channel: true, recipient: true, status: true, provider: true, providerMessageId: true, error: true, attempts: true, sentAt: true, createdAt: true,
        notification: { select: { category: true, title: true, user: { select: { fullName: true } } } },
      },
    }));
  }

  @Post('deliveries/:id/retry')
  @HttpCode(200)
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'Queue a failed message again' })
  retry(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.requireAll(a);
    return this.db.run(async (tx) => {
      const { count } = await tx.notificationDelivery.updateMany({ where: { id, status: 'FAILED' }, data: { status: 'QUEUED', attempts: 0, nextAttemptAt: new Date(), error: null } });
      if (!count) throw new NotFoundException('No failed message with that id');
      return { id, status: 'QUEUED' };
    });
  }

  @Post('test')
  @HttpCode(200)
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'Send yourself a test message on every channel the school uses' })
  async test(@CurrentSchoolActor() a: SchoolActor, @Body() dto: TestDto) {
    this.requireAll(a);
    await this.db.run(async (tx) => {
      const school = await tx.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { name: true } });
      await this.svc.notify(tx, a.schoolId, { userIds: [a.userId], template: 'system.test', params: { school: school.name }, link: '/notifications' });
    });
    return dto.sendNow === false ? { queued: true } : this.svc.dispatchSchool(a.schoolId);
  }

  @Post('dispatch')
  @HttpCode(200)
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'Send queued messages now (the background job does this every few seconds)' })
  dispatch(@CurrentSchoolActor() a: SchoolActor) {
    this.requireAll(a);
    return this.svc.dispatchSchool(a.schoolId, 500);
  }

  @Post('reminders/run')
  @HttpCode(200)
  @RequirePermissions('notifications:manage')
  @ApiOperation({ summary: 'Run today\'s fee and library reminders now (the background job runs them every morning)' })
  runReminders(@CurrentSchoolActor() a: SchoolActor) {
    this.requireAll(a);
    return this.reminders.runSchool(a.schoolId);
  }

  private requireAll(a: SchoolActor) {
    this.scope.requireAll(a, 'notifications:manage');
  }
}
