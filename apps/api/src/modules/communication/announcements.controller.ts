import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { dateOnly } from '../../common/dates.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AnnouncementQueryDto, CreateAnnouncementDto } from './dto.js';

const FAMILY_AUDIENCES = ['STUDENTS', 'GUARDIANS', 'STUDENTS_AND_GUARDIANS'] as const;

export const ANNOUNCEMENT_SELECT = {
  id: true, title: true, body: true, audience: true, gradeIds: true, sectionIds: true, eventDate: true, isPinned: true, publishedAt: true, expiresAt: true,
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.AnnouncementSelect;

@ApiTags('Announcements & events')
@ApiCookieAuth()
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  /**
   * Who sees what: staff see school-wide and staff notices (and their own posts);
   * students see student notices for their class or section; parents see parent
   * notices for any of their children's classes or sections.
   */
  static async visibleWhere(tx: Tx, scope: AccessScopeService, a: SchoolActor): Promise<Prisma.AnnouncementWhereInput> {
    const now = new Date();
    const live: Prisma.AnnouncementWhereInput = { publishedAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    if (scope.has(a, 'announcements:manage', 'ALL')) return live;
    if (a.userType === 'STAFF') return { AND: [live, { OR: [{ audience: { in: ['EVERYONE', 'STAFF'] } }, { createdById: a.userId }] }] };
    const students = await tx.student.findMany({
      where: scope.studentWhere(a, 'students:read'),
      select: { enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { sectionId: true, section: { select: { gradeId: true } } } } },
    });
    const sectionIds = students.flatMap((s) => s.enrollments.map((e) => e.sectionId));
    const gradeIds = students.flatMap((s) => s.enrollments.map((e) => e.section.gradeId));
    const audiences = a.userType === 'STUDENT' ? ['EVERYONE', 'STUDENTS', 'STUDENTS_AND_GUARDIANS'] as const : ['EVERYONE', 'GUARDIANS', 'STUDENTS_AND_GUARDIANS'] as const;
    return {
      AND: [live, { audience: { in: [...audiences] } }, {
        OR: [
          { gradeIds: { isEmpty: true }, sectionIds: { isEmpty: true } },
          { gradeIds: { hasSome: gradeIds } },
          { sectionIds: { hasSome: sectionIds } },
        ],
      }],
    };
  }

  @Get()
  @RequirePermissions('announcements:read')
  @ApiOperation({ summary: 'Announcements (or upcoming events) addressed to the caller' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: AnnouncementQueryDto) {
    return this.db.run(async (tx) => {
      const where = await AnnouncementsController.visibleWhere(tx, this.scope, a);
      if (q.events) {
        const today = await this.settings.today(a.schoolId);
        return tx.announcement.findMany({ where: { AND: [where, { eventDate: { gte: today } }] }, select: ANNOUNCEMENT_SELECT, orderBy: { eventDate: 'asc' }, take: q.limit });
      }
      const items = await tx.announcement.findMany({ where, select: ANNOUNCEMENT_SELECT, orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }], take: q.limit });
      return items.map((i) => ({ ...i, canDelete: this.scope.has(a, 'announcements:manage', 'ALL') || i.createdBy.id === a.userId }));
    });
  }

  @Post()
  @RequirePermissions('announcements:manage')
  @ApiOperation({ summary: 'Publish an announcement. Teachers may post only to students and parents of sections they teach.' })
  create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateAnnouncementDto) {
    return this.db.run(async (tx) => {
      const sectionIds = [...new Set(dto.sectionIds ?? [])];
      const gradeIds = [...new Set(dto.gradeIds ?? [])];
      if (!this.scope.has(a, 'announcements:manage', 'ALL')) {
        if (!(FAMILY_AUDIENCES as readonly string[]).includes(dto.audience)) throw new ForbiddenException('Teachers can post to students and parents only');
        if (!sectionIds.length || gradeIds.length) throw new ForbiddenException('Pick the sections you teach');
        if (dto.isPinned) throw new ForbiddenException('Only the school office can pin announcements');
        const mine = await this.scope.sectionIds(tx, a, 'announcements:manage');
        if (mine && sectionIds.some((s) => !mine.includes(s))) throw new ForbiddenException('You can only post to sections you teach');
      }
      if (gradeIds.length && (await tx.grade.count({ where: { id: { in: gradeIds } } })) !== gradeIds.length) throw new BadRequestException('Unknown class');
      if (sectionIds.length && (await tx.section.count({ where: { id: { in: sectionIds } } })) !== sectionIds.length) throw new BadRequestException('Unknown section');
      if (dto.audience === 'STAFF' && (gradeIds.length || sectionIds.length)) throw new BadRequestException('Staff notices cannot target classes');
      const row = await tx.announcement.create({
        data: {
          schoolId: a.schoolId, title: dto.title, body: dto.body, audience: dto.audience, gradeIds, sectionIds,
          eventDate: dto.eventDate ? dateOnly(dto.eventDate) : null, isPinned: dto.isPinned ?? false,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null, createdById: a.userId,
        },
        select: ANNOUNCEMENT_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'announcement.published', entityType: 'announcement', entityId: row.id, metadata: { audience: dto.audience, sectionIds, gradeIds } });
      await this.notifyAudience(tx, a, { id: row.id, title: dto.title, body: dto.body, audience: dto.audience, gradeIds, sectionIds });
      return row;
    });
  }

  /** Everyone the notice is addressed to gets it in their inbox (and by email if the school routes notices there). */
  private async notifyAudience(tx: Tx, a: SchoolActor, n: { id: string; title: string; body: string; audience: string; gradeIds: string[]; sectionIds: string[] }) {
    const staff = n.audience === 'EVERYONE' || n.audience === 'STAFF';
    const students = ['EVERYONE', 'STUDENTS', 'STUDENTS_AND_GUARDIANS'].includes(n.audience);
    const guardians = ['EVERYONE', 'GUARDIANS', 'STUDENTS_AND_GUARDIANS'].includes(n.audience);
    const userIds = [
      ...(staff && !n.gradeIds.length && !n.sectionIds.length ? await this.notifications.staffUsers(tx) : []),
      ...(students || guardians ? (await this.notifications.familyUsers(tx, { gradeIds: n.gradeIds, sectionIds: n.sectionIds, students, guardians })).map((r) => r.userId) : []),
    ];
    const body = n.body.length > 300 ? `${n.body.slice(0, 299)}…` : n.body;
    await this.notifications.notify(tx, a.schoolId, { userIds, template: 'announcement.published', params: { title: n.title, body }, link: '/announcements', dedupeKey: `announcement:${n.id}`, except: a.userId });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('announcements:manage')
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.run(async (tx) => {
      const row = await tx.announcement.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Announcement not found');
      if (!this.scope.has(a, 'announcements:manage', 'ALL') && row.createdById !== a.userId) throw new ForbiddenException('You can remove only your own announcements');
      await tx.announcement.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'announcement.deleted', entityType: 'announcement', entityId: id, metadata: { title: row.title } });
    });
  }
}
