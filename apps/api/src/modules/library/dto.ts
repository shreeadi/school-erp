import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { PageQueryDto } from '../../common/pagination.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class BookQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Title, author, ISBN or accession number' }) @IsOptional() @IsString() @Length(1, 100) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) category?: string;
  @ApiPropertyOptional({ description: 'Only titles with a copy on the shelf' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() available?: boolean;
}

export class CreateBookDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 300) title: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 200) author?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[0-9Xx -]{10,17}$/) isbn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) publisher?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40) shelf?: string;
  @ApiPropertyOptional({ description: 'Number of copies to add, numbered automatically', default: 1 }) @IsOptional() @IsInt() @Min(0) @Max(200) copies?: number;
  @ApiPropertyOptional({ type: [String], description: 'Or give the accession numbers yourself' }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @Matches(/^[A-Za-z0-9/-]{1,20}$/, { each: true }) accessionNumbers?: string[];
}

export class UpdateBookDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 300) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) author?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[0-9Xx -]{10,17}$/) isbn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) publisher?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40) shelf?: string;
}

export class AddCopiesDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(200) count?: number;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @Matches(/^[A-Za-z0-9/-]{1,20}$/, { each: true }) accessionNumbers?: string[];
}

export class UpdateCopyDto {
  @ApiProperty({ enum: ['AVAILABLE', 'LOST', 'WITHDRAWN'] }) @IsEnum(['AVAILABLE', 'LOST', 'WITHDRAWN']) status: 'AVAILABLE' | 'LOST' | 'WITHDRAWN';
}

export class IssueDto {
  @ApiProperty({ description: 'Accession number of the copy (as scanned or typed)' }) @Transform(trim) @IsString() @Length(1, 20) accessionNumber: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() staffId?: string;
  @ApiPropertyOptional({ description: 'Defaults to the school\'s loan period' }) @IsOptional() @IsDateString({ strict: true }) dueOn?: string;
}

export class ReturnDto {
  @ApiPropertyOptional({ description: 'Waive the late fine (school-wide manage scope)' }) @IsOptional() @IsBoolean() waiveFine?: boolean;
  @ApiPropertyOptional({ description: 'The borrower lost the copy' }) @IsOptional() @IsBoolean() lost?: boolean;
}

const LOAN_STATES = ['open', 'overdue', 'returned', 'all'] as const;
export class LoanQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: LOAN_STATES, default: 'open' }) @IsOptional() @IsEnum(LOAN_STATES) state: (typeof LOAN_STATES)[number] = 'open';
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() staffId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => String) @IsString() @Length(1, 20) accessionNumber?: string;
}
