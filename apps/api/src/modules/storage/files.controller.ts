import {
  BadRequestException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe,
  Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiCookieAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { CurrentSchoolActor, Public } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { loadConfig } from '../../config/env.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';
import { classifyUpload, inlineSafe, safeFileName } from './file-types.js';
import { StorageService } from './storage.service.js';

const UPLOAD_PERMISSIONS = ['homework:manage', 'homework:submit', 'materials:manage'] as const;

export const FILE_SELECT = { id: true, originalName: true, contentType: true, sizeBytes: true, createdAt: true } as const;

@ApiTags('Files')
@ApiCookieAuth()
@Controller('files')
export class FilesController {
  constructor(
    private readonly db: TenantDb,
    private readonly scope: AccessScopeService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Upload a file. It stays private to the uploader until attached to homework, a submission or a study material.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: loadConfig().storage.maxFileBytes, files: 1 } }))
  async upload(@CurrentSchoolActor() a: SchoolActor, @UploadedFile() file?: Express.Multer.File) {
    if (!UPLOAD_PERMISSIONS.some((p) => this.scope.has(a, p))) throw new ForbiddenException('You cannot upload files');
    if (!file) throw new BadRequestException('Attach a file in the "file" field');
    const name = safeFileName(Buffer.from(file.originalname, 'latin1').toString('utf8'));
    const { ext, contentType } = classifyUpload(name, file.buffer);
    const key = this.storage.newKey(a.schoolId, ext);
    await this.storage.put(key, file.buffer, contentType);
    try {
      return await this.db.run((tx) => tx.storedFile.create({
        data: {
          schoolId: a.schoolId, storageKey: key, originalName: name, contentType, sizeBytes: file.size,
          sha256: createHash('sha256').update(file.buffer).digest('hex'), uploadedById: a.userId,
        },
        select: FILE_SELECT,
      }));
    } catch (err) {
      await this.storage.remove(key).catch(() => undefined);
      throw err;
    }
  }

  @Get(':id/url')
  @ApiOperation({ summary: 'A short-lived download link. Allowed only if the caller can see the record the file belongs to.' })
  @ApiQuery({ name: 'inline', required: false, description: 'View in the browser (PDF and images only)' })
  url(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Query('inline') inline?: string) {
    return this.db.run(async (tx) => {
      const f = await tx.storedFile.findFirst({ where: { AND: [{ id }, this.visibleFileWhere(a)] } });
      if (!f) throw new NotFoundException('File not found');
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'file.download_link', entityType: 'file', entityId: f.id });
      return this.storage.signedUrl(f.storageKey, f.originalName, f.contentType, inline === 'true' && inlineSafe(f.contentType));
    });
  }

  @Get('download')
  @Public()
  @ApiOperation({ summary: 'Serves a file for a signed link (local storage driver only).' })
  async download(@Query('token') token: string, @Res({ passthrough: true }) res: Response) {
    if (this.storage.driver !== 'local') throw new NotFoundException();
    const claims = token ? this.storage.verifyToken(token) : null;
    if (!claims) throw new ForbiddenException('This link is invalid or has expired');
    const { stream, size } = await this.storage.openLocal(claims.k);
    res.set({
      'Content-Type': claims.t,
      'Content-Length': String(size),
      'Content-Disposition': `${claims.i ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(claims.n)}`,
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(stream);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a file you uploaded (not one on graded work)' })
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const key = await this.db.run(async (tx) => {
      const f = await tx.storedFile.findFirst({ where: { id, uploadedById: a.userId }, include: { submission: { select: { status: true } } } });
      if (!f) throw new NotFoundException('File not found');
      if (f.submission?.status === 'GRADED') throw new BadRequestException('Files on graded work cannot be removed');
      await tx.storedFile.delete({ where: { id } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'file.deleted', entityType: 'file', entityId: id });
      return f.storageKey;
    });
    await this.storage.remove(key).catch(() => undefined);
  }

  /** A file is visible to its uploader, or to whoever can see the record it is attached to. */
  private visibleFileWhere(a: SchoolActor) {
    const or: object[] = [{ uploadedById: a.userId }];
    if (this.scope.has(a, 'homework:read')) {
      or.push({ homework: this.scope.homeworkWhere(a) });
      or.push({ submission: this.scope.submissionWhere(a) });
    }
    if (this.scope.has(a, 'materials:read')) or.push({ material: this.scope.materialWhere(a) });
    return { OR: or };
  }
}
