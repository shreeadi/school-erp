import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '../../generated/prisma/client.js';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { attachFiles } from '../storage/attach.js';
import { AiIndexService } from '../ai/ai-index.service.js';
import { FILE_SELECT } from '../storage/files.controller.js';
import { CreateMaterialDto, MaterialQueryDto, UpdateMaterialDto } from './dto.js';

const MATERIAL_SELECT = {
  id: true, chapter: true, title: true, description: true, linkUrl: true, createdAt: true, updatedAt: true,
  grade: { select: { id: true, name: true } },
  subject: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, user: { select: { fullName: true } } } },
  sections: { select: { section: { select: { id: true, name: true } } } },
  files: { select: FILE_SELECT },
} satisfies Prisma.StudyMaterialSelect;

@ApiTags('Study materials')
@ApiCookieAuth()
@Controller('materials')
export class MaterialsController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly storage: StorageService, private readonly audit: AuditService, private readonly aiIndex: AiIndexService) {}

  @Get()
  @RequirePermissions('materials:read')
  @ApiOperation({ summary: 'Notes and study materials, by subject and chapter' })
  list(@CurrentSchoolActor() a: SchoolActor, @Query() q: MaterialQueryDto) {
    return this.db.run(async (tx) => {
      const and: Prisma.StudyMaterialWhereInput[] = [this.scope.materialWhere(a)];
      if (q.studentId) {
        await this.scope.assertStudent(tx, a, q.studentId, 'materials:read');
        const enr = await this.scope.currentEnrollment(tx, q.studentId);
        and.push({ sections: { some: { sectionId: enr?.sectionId ?? '00000000-0000-0000-0000-000000000000' } } });
      }
      if (q.subjectId) and.push({ subjectId: q.subjectId });
      if (q.gradeId) and.push({ gradeId: q.gradeId });
      const items = await tx.studyMaterial.findMany({ where: { AND: and }, select: MATERIAL_SELECT, orderBy: [{ subject: { name: 'asc' } }, { chapter: 'asc' }, { createdAt: 'desc' }], take: 500 });
      return items.map((m) => ({ ...m, sections: m.sections.map((s) => s.section), canEdit: this.canEdit(a, m.createdBy.id) }));
    });
  }

  @Post()
  @RequirePermissions('materials:manage')
  @ApiOperation({ summary: 'Share notes or a study material with sections where you teach the subject' })
  async create(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateMaterialDto) {
    if (!a.staffId) throw new ForbiddenException('Only staff can share materials');
    const staffId = a.staffId;
    if (!dto.fileIds?.length && !dto.linkUrl && !dto.description) throw new BadRequestException('Attach a file, a link or a description');
    const created = await this.db.run(async (tx) => {
      const sectionIds = [...new Set(dto.sectionIds)];
      for (const sid of sectionIds) await this.scope.assertTeaches(tx, a, 'materials:manage', sid, dto.subjectId);
      const sections = await tx.section.findMany({ where: { id: { in: sectionIds } }, select: { gradeId: true, academicYearId: true } });
      if (new Set(sections.map((s) => s.gradeId)).size !== 1) throw new BadRequestException('Share a material with sections of one class at a time');
      const { gradeId, academicYearId } = sections[0];
      const m = await tx.studyMaterial.create({
        data: {
          schoolId: a.schoolId, academicYearId, gradeId, subjectId: dto.subjectId, chapter: dto.chapter, title: dto.title,
          description: dto.description, linkUrl: dto.linkUrl, createdById: staffId,
          sections: { createMany: { data: sectionIds.map((sectionId) => ({ sectionId })) } },
        },
      });
      await attachFiles(tx, a.userId, dto.fileIds, { materialId: m.id });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'material.created', entityType: 'study_material', entityId: m.id, metadata: { sectionIds } });
      return tx.studyMaterial.findUniqueOrThrow({ where: { id: m.id }, select: MATERIAL_SELECT });
    });
    this.indexLater(a, created.id);
    return created;
  }

  /** Adds the material to the study assistant's index in the background; the assistant also catches up on its own. */
  private indexLater(a: SchoolActor, materialId: string) {
    void this.aiIndex.indexMaterial(a, materialId);
  }

  @Patch(':id')
  @RequirePermissions('materials:manage')
  async update(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMaterialDto) {
    const updated = await this.db.run(async (tx) => {
      const m = await tx.studyMaterial.findFirst({ where: { AND: [{ id }, this.scope.materialWhere(a, 'materials:manage')] } });
      if (!m) throw new NotFoundException('Material not found');
      if (!this.canEdit(a, m.createdById)) throw new ForbiddenException('Only the teacher who shared this material can change it');
      const { fileIds, ...rest } = dto;
      await tx.studyMaterial.update({ where: { id }, data: rest });
      await attachFiles(tx, a.userId, fileIds, { materialId: id });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'material.updated', entityType: 'study_material', entityId: id });
      return tx.studyMaterial.findUniqueOrThrow({ where: { id }, select: MATERIAL_SELECT });
    });
    this.indexLater(a, id);
    return updated;
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('materials:manage')
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const keys = await this.db.run(async (tx) => {
      const m = await tx.studyMaterial.findFirst({ where: { AND: [{ id }, this.scope.materialWhere(a, 'materials:manage')] }, include: { files: { select: { storageKey: true } } } });
      if (!m) throw new NotFoundException('Material not found');
      if (!this.canEdit(a, m.createdById)) throw new ForbiddenException('Only the teacher who shared this material can remove it');
      await tx.studyMaterial.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'material.deleted', entityType: 'study_material', entityId: id, metadata: { title: m.title } });
      return m.files.map((f) => f.storageKey);
    });
    for (const k of keys) await this.storage.remove(k).catch(() => undefined);
  }

  private canEdit(a: SchoolActor, createdById: string) {
    return this.scope.has(a, 'materials:manage', 'ALL') || (this.scope.has(a, 'materials:manage', 'ASSIGNED') && a.staffId === createdById);
  }
}
