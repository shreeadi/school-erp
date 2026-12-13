import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEnum, IsOptional, IsString, IsUUID, Length, Matches, ValidateNested } from 'class-validator';

export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'] as const;
export type AttendanceStatusValue = (typeof ATTENDANCE_STATUSES)[number];

export class RollQueryDto {
  @ApiProperty() @IsUUID() sectionId: string;
  @ApiProperty({ example: '2026-12-08' }) @IsDateString({ strict: true }) date: string;
  @ApiPropertyOptional({ description: 'Omit for the daily roll call' }) @IsOptional() @IsUUID() periodId?: string;
}

export class RollEntryDto {
  @ApiProperty() @IsUUID() studentId: string;
  @ApiProperty({ enum: ATTENDANCE_STATUSES }) @IsEnum(ATTENDANCE_STATUSES) status: AttendanceStatusValue;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) remark?: string;
}

export class SaveRollDto extends RollQueryDto {
  @ApiPropertyOptional({ description: 'Subject taught in the period (defaults to the timetable)' }) @IsOptional() @IsUUID() subjectId?: string;
  @ApiProperty({ type: [RollEntryDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RollEntryDto)
  entries: RollEntryDto[];
}

export class RangeQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) to?: string;
}

export class MonthQueryDto {
  @ApiPropertyOptional({ example: '2026-11' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}

export class DateQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) date?: string;
}
