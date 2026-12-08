import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';

export const AUDIENCES = ['EVERYONE', 'STAFF', 'STUDENTS', 'GUARDIANS', 'STUDENTS_AND_GUARDIANS'] as const;

export class AnnouncementQueryDto {
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit: number = 20;
  @ApiPropertyOptional({ description: 'Only events (with a date), upcoming first' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() events?: boolean;
}

export class CreateAnnouncementDto {
  @ApiProperty() @IsString() @Length(3, 200) title: string;
  @ApiProperty() @IsString() @Length(1, 10_000) body: string;
  @ApiProperty({ enum: AUDIENCES }) @IsEnum(AUDIENCES) audience: (typeof AUDIENCES)[number];
  @ApiPropertyOptional({ type: [String], description: 'Limit to these classes' }) @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) gradeIds?: string[];
  @ApiPropertyOptional({ type: [String], description: 'Limit to these sections' }) @IsOptional() @IsArray() @ArrayMaxSize(60) @IsUUID('all', { each: true }) sectionIds?: string[];
  @ApiPropertyOptional({ description: 'Makes it an event on this date' }) @IsOptional() @IsDateString({ strict: true }) eventDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPinned?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
}

export class LeaveQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] }) @IsOptional() @IsEnum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
}

export class ApplyLeaveDto {
  @ApiProperty() @IsUUID() studentId: string;
  @ApiProperty() @IsDateString({ strict: true }) fromDate: string;
  @ApiProperty() @IsDateString({ strict: true }) toDate: string;
  @ApiProperty() @IsString() @Length(3, 1000) reason: string;
}

export class ReviewLeaveDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsEnum(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 500) note?: string;
}
