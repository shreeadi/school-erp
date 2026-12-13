import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsEmail, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { Gender, GuardianRelationship } from '../../generated/prisma/enums.js';
import { PageQueryDto } from '../../common/pagination.js';

const PHONE = /^\+?[0-9]{10,15}$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const email = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : undefined);

export class EnquiryDto {
  @ApiProperty() @IsUUID() academicYearId: string;
  @ApiProperty({ description: 'Class applied for' }) @IsUUID() gradeId: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) firstName: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(0, 80) lastName?: string;
  @ApiProperty({ example: '2019-06-15' }) @IsDateString({ strict: true }) dateOfBirth: string;
  @ApiProperty({ enum: Gender }) @IsEnum(Gender) gender: Gender;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) previousSchool?: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 120) guardianName: string;
  @ApiProperty({ enum: GuardianRelationship }) @IsEnum(GuardianRelationship) guardianRelation: GuardianRelationship;
  @ApiProperty({ example: '+919876543210' }) @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '') : value)) @Matches(PHONE) guardianPhone: string;
  @ApiPropertyOptional() @IsOptional() @Transform(email) @IsEmail() guardianEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 400) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}

export class CreateApplicationDto extends EnquiryDto {
  @ApiPropertyOptional({ enum: ['ENQUIRY', 'APPLIED'], default: 'APPLIED' }) @IsOptional() @IsEnum(['ENQUIRY', 'APPLIED']) status?: 'ENQUIRY' | 'APPLIED';
}

export class UpdateApplicationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() gradeId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 80) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(0, 80) lastName?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) dateOfBirth?: string;
  @ApiPropertyOptional({ enum: Gender }) @IsOptional() @IsEnum(Gender) gender?: Gender;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 200) previousSchool?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 120) guardianName?: string;
  @ApiPropertyOptional({ enum: GuardianRelationship }) @IsOptional() @IsEnum(GuardianRelationship) guardianRelation?: GuardianRelationship;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) guardianPhone?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(email) @IsEmail() guardianEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 400) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}

export const MOVES = ['APPLIED', 'INTERVIEW', 'OFFERED', 'REJECTED', 'WITHDRAWN'] as const;
export type Move = (typeof MOVES)[number];

export class MoveDto {
  @ApiProperty({ enum: MOVES }) @IsEnum(MOVES) status: Move;
  @ApiPropertyOptional({ description: 'Required when moving to INTERVIEW' }) @IsOptional() @IsDateString() interviewAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 1000) note?: string;
}

export class AdmitApplicationDto {
  @ApiProperty({ description: 'A section of the class applied for, in the application\'s academic year' }) @IsUUID() sectionId: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(999) rollNumber?: number;
  @ApiPropertyOptional({ example: '2027-04-01', description: 'Defaults to today' }) @IsOptional() @IsDateString({ strict: true }) admissionDate?: string;
}

const STATUSES = ['ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED', 'ADMITTED', 'REJECTED', 'WITHDRAWN'] as const;
export class ApplicationQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() gradeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional({ description: 'Child or guardian name, phone or application number' }) @IsOptional() @IsString() @Length(1, 100) search?: string;
}
