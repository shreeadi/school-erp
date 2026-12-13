import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AiIndexService } from './ai-index.service.js';
import { ReindexDto } from './dto.js';

/** AI settings and the study-material index, for the school office. */
@ApiTags('AI')
@ApiCookieAuth()
@Controller('ai/admin')
export class AiAdminController {
  constructor(private readonly db: TenantDb, private readonly index: AiIndexService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService) {}

  @Get('status')
  @RequirePermissions('ai:manage')
  @ApiOperation({ summary: 'AI settings, whether the AI service and a language model are available, and the state of the materials index' })
  async status(@CurrentSchoolActor() a: SchoolActor) {
    const [svc, settings] = await Promise.all([this.index.serviceStatus(a), this.settings.ai(a.schoolId)]);
    return this.db.run(async (tx) => {
      const [materials, byStatus, failed] = await Promise.all([
        tx.studyMaterial.count(),
        tx.aiDocument.groupBy({ by: ['status'], _count: { _all: true }, _sum: { chunkCount: true } }),
        tx.aiDocument.findMany({ where: { status: 'FAILED' }, take: 20, orderBy: { updatedAt: 'desc' }, select: { materialId: true, error: true, updatedAt: true, material: { select: { title: true, chapter: true } } } }),
      ]);
      const count = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
      return {
        settings, service: svc ? { reachable: true, ...svc } : { reachable: false, llmConfigured: false, model: null, embeddingModel: null },
        index: { materials, indexed: count('INDEXED'), failed: count('FAILED'), notIndexed: materials - count('INDEXED') - count('FAILED'), chunks: byStatus.reduce((s, b) => s + (b._sum.chunkCount ?? 0), 0) },
        failed,
      };
    });
  }

  @Post('reindex')
  @HttpCode(200)
  @RequirePermissions('ai:manage')
  @ApiOperation({ summary: 'Index new and changed study materials (or all of them, with force)' })
  async reindex(@CurrentSchoolActor() a: SchoolActor, @Body() dto: ReindexDto) {
    const r = await this.index.reindex(a, { force: dto.force, max: 200 });
    await this.db.run((tx) => this.audit.record(tx, { schoolId: a.schoolId, action: 'ai.reindexed', entityType: 'school', entityId: a.schoolId, metadata: { attempted: r.attempted, indexed: r.indexed, failed: r.failed.length, force: !!dto.force } }));
    return r;
  }

  @Post('materials/:id/reindex')
  @HttpCode(200)
  @RequirePermissions('ai:manage')
  async reindexOne(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.index.indexMaterial(a, id);
    if (!r) throw new NotFoundException('Material not found');
    return r;
  }
}
