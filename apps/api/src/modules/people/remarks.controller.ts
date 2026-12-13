import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { AuditService } from '../audit/audit.service.js';

const CATEGORIES = ['ACADEMIC', 'BEHAVIOUR', 'ACHIEVEMENT', 'SUPPORT_NEEDED'] as const;

class CreateRemarkDto {
  @ApiProperty({ enum: CATEGORIES }) @IsEnum(CATEGORIES) category: (typeof CATEGORIES)[number];
  @ApiProperty() @IsString() @Length(3, 2000) text: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() subjectId?: string;
  @ApiPropertyOptional({ description: 'Show to the student and parents' }) @IsOptional() @IsBoolean() sharedWithFamily?: boolean;
}

@ApiTags('Students')
@ApiCookieAuth()
@Controller('students/:studentId/remarks')
export class RemarksController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('remarks:read')
  @ApiOperation({ summary: 'Teacher remarks. Students and parents see only remarks shared with the family.' })
  list(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'remarks:read');
      return tx.studentRemark.findMany({
        where: { studentId, ...(a.userType === 'STAFF' ? {} : { sharedWithFamily: true }) },
        orderBy: { createdAt: 'desc' },
        select: { id: true, category: true, text: true, sharedWithFamily: true, createdAt: true, subject: { select: { id: true, name: true } }, staff: { select: { id: true, user: { select: { fullName: true } } } } },
      });
    });
  }

  @Post()
  @RequirePermissions('remarks:manage')
  @ApiOperation({ summary: 'Add a remark on a student you teach' })
  create(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string, @Body() dto: CreateRemarkDto) {
    if (!a.staffId) throw new ForbiddenException('Only staff can add remarks');
    const staffId = a.staffId;
    return this.db.run(async (tx) => {
      await this.scope.assertStudent(tx, a, studentId, 'remarks:manage');
      const r = await tx.studentRemark.create({
        data: { schoolId: a.schoolId, studentId, staffId, category: dto.category, text: dto.text, subjectId: dto.subjectId, sharedWithFamily: dto.sharedWithFamily ?? false },
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'student.remark_added', entityType: 'student', entityId: studentId, metadata: { remarkId: r.id, category: dto.category } });
      return r;
    });
  }
}
