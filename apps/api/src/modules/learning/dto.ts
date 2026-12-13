import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUrl, IsUUID, Length, Max, Min,
} from 'class-validator';
import { PageQueryDto } from '../../common/pagination.js';

export class HomeworkQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() sectionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() subjectId?: string;
  @ApiPropertyOptional({ description: 'Parents: which child (defaults to all linked children)' }) @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional({ enum: ['upcoming', 'past', 'all'] }) @IsOptional() @IsEnum(['upcoming', 'past', 'all']) when?: 'upcoming' | 'past' | 'all';
  @ApiPropertyOptional({ description: 'Teachers: only homework I set' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() mine?: boolean;
}

export class CreateHomeworkDto {
  @ApiProperty() @IsUUID() sectionId: string;
  @ApiProperty() @IsUUID() subjectId: string;
  @ApiProperty() @IsString() @Length(3, 200) title: string;
  @ApiProperty() @IsString() @Length(1, 10_000) instructions: string;
  @ApiProperty({ example: '2026-12-12T18:00:00+05:30' }) @IsDateString() dueAt: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) maxMarks?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() allowSubmissions?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() allowLate?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) fileIds?: string[];
}

export class UpdateHomeworkDto extends PartialType(OmitType(CreateHomeworkDto, ['sectionId', 'subjectId'] as const)) {}

export class SubmitHomeworkDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 20_000) text?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) fileIds?: string[];
}

export class GradeSubmissionDto {
  @ApiProperty({ enum: ['GRADED', 'RETURNED'], description: 'RETURNED sends it back for rework' }) @IsEnum(['GRADED', 'RETURNED']) status: 'GRADED' | 'RETURNED';
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) marks?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 5000) feedback?: string;
}

export class MaterialQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() subjectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() gradeId?: string;
  @ApiPropertyOptional({ description: 'Students and parents: materials for this child\'s class' }) @IsOptional() @IsUUID() studentId?: string;
}

export class CreateMaterialDto {
  @ApiProperty() @IsUUID() subjectId: string;
  @ApiProperty({ type: [String], description: 'Sections to share with (same class)' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID('all', { each: true }) sectionIds: string[];
  @ApiProperty({ example: 'Chapter 3: Fractions' }) @IsString() @Length(1, 120) chapter: string;
  @ApiProperty() @IsString() @Length(3, 200) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 5000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) linkUrl?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) fileIds?: string[];
}

export class UpdateMaterialDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 120) chapter?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(3, 200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 5000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) linkUrl?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) fileIds?: string[];
}
