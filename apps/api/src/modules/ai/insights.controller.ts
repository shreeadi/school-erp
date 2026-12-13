import { Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AiClientService } from './ai-client.service.js';
import { AnalyticsService, schoolHighlights } from './analytics.service.js';
import { anonymise, InsightsService } from './insights.service.js';

interface SummaryOut { available: boolean; summary: string | null; reason?: string }

/**
 * Class insights for teachers (the sections they teach or lead) and school
 * analytics for leaders. The figures and highlights are computed here by plain
 * rules; the optional written summary comes from the AI service, which only
 * ever sees anonymised figures.
 */
@ApiTags('AI')
@ApiCookieAuth()
@Controller('ai')
export class InsightsController {
  constructor(
    private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService,
    private readonly insights: InsightsService, private readonly analytics: AnalyticsService, private readonly ai: AiClientService,
    private readonly audit: AuditService,
  ) {}

  private async enabled(a: SchoolActor) {
    const ai = await this.settings.ai(a.schoolId);
    if (!ai.insightsEnabled) throw new ForbiddenException('Insights are switched off for this school');
    const cfg = await this.settings.get(a.schoolId);
    return { threshold: cfg.attendanceShortagePercent, today: await this.settings.today(a.schoolId) };
  }

  @Get('insights/sections')
  @RequirePermissions('ai.insights:read')
  @ApiOperation({ summary: 'Sections (this year) whose insights I can see' })
  sections(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run((tx) => tx.section.findMany({
      where: { AND: [{ academicYear: { isCurrent: true } }, this.scope.sectionWhere(a, 'ai.insights:read')] },
      select: { id: true, name: true, grade: { select: { id: true, name: true } }, classTeacherId: true, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } },
      orderBy: [{ grade: { sortOrder: 'asc' } }, { name: 'asc' }],
    }).then((rows) => rows.map((s) => ({ id: s.id, name: `${s.grade.name} ${s.name}`, students: s._count.enrollments, isClassTeacher: !!a.staffId && s.classTeacherId === a.staffId }))));
  }

  private async load(a: SchoolActor, sectionId: string) {
    const { threshold, today } = await this.enabled(a);
    return this.db.run(async (tx) => {
      const visible = await tx.section.count({ where: { AND: [{ id: sectionId }, this.scope.sectionWhere(a, 'ai.insights:read')] } });
      if (!visible) throw new NotFoundException('Section not found');
      const ins = await this.insights.forSection(tx, sectionId, today, threshold);
      if (!ins) throw new NotFoundException('Section not found');
      return ins;
    });
  }

  @Get('insights/sections/:id')
  @RequirePermissions('ai.insights:read')
  @ApiOperation({ summary: 'Students who may need attention in a class, with the reasons, from attendance, marks and homework' })
  section(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.load(a, id);
  }

  @Post('insights/sections/:id/summary')
  @RequirePermissions('ai.insights:read')
  @ApiOperation({ summary: 'A short written summary of a class\'s insights. Student names are never sent to the model.' })
  async sectionSummary(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const ins = await this.load(a, id);
    const { facts, restore } = anonymise(ins);
    const out = await this.ai.post<SummaryOut>(a, '/v1/summaries', { kind: 'class', facts });
    await this.db.run((tx) => this.audit.record(tx, { schoolId: a.schoolId, action: 'ai.class_summary', entityType: 'section', entityId: id, metadata: { available: out.available } }));
    return { available: out.available, summary: out.summary ? restore(out.summary) : null, reason: out.reason ?? null };
  }

  @Get('analytics/overview')
  @RequirePermissions('ai.analytics:read')
  @ApiOperation({ summary: 'School analytics: attendance trend, results, students needing attention and, where you have access, fees, admissions, library and staff' })
  async overview(@CurrentSchoolActor() a: SchoolActor) {
    const { threshold, today } = await this.enabled(a);
    const withInsights = this.scope.has(a, 'ai.insights:read', 'ALL');
    const data = await this.db.run((tx) => this.analytics.overview(tx, a, today, threshold, withInsights), { timeoutMs: 30_000 });
    return { ...data, highlights: schoolHighlights(data) };
  }

  @Post('analytics/briefing')
  @RequirePermissions('ai.analytics:read')
  @ApiOperation({ summary: 'A written briefing on the school\'s figures from the language model (no student names are sent)' })
  async briefing(@CurrentSchoolActor() a: SchoolActor) {
    const { threshold, today } = await this.enabled(a);
    const withInsights = this.scope.has(a, 'ai.insights:read', 'ALL');
    const data = await this.db.run((tx) => this.analytics.overview(tx, a, today, threshold, withInsights), { timeoutMs: 30_000 });
    // Aggregates only: class names and counts, never students.
    const out = await this.ai.post<SummaryOut>(a, '/v1/summaries', { kind: 'school', facts: data });
    await this.db.run((tx) => this.audit.record(tx, { schoolId: a.schoolId, action: 'ai.school_briefing', entityType: 'school', entityId: a.schoolId, metadata: { available: out.available } }));
    return { available: out.available, summary: out.summary, reason: out.reason ?? null, highlights: schoolHighlights(data) };
  }
}
