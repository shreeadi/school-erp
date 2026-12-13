import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'CL' }) @IsString() @Matches(/^[A-Za-z0-9_-]{1,12}$/) code: string;
  @ApiProperty({ example: 'Casual leave' }) @IsString() @Length(2, 60) name: string;
  @ApiPropertyOptional({ description: 'Days per academic year; leave out for no limit' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(365) annualDays?: number | null;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isPaid?: boolean;
}

export class UpdateLeaveTypeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 60) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(365) annualDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPaid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export class StaffLeaveQueryDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsEnum(STATUSES) status?: (typeof STATUSES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() staffId?: string;
  @ApiPropertyOptional({ description: 'Only your own applications' }) @IsOptional() @Type(() => String) @IsEnum(['true', 'false']) mine?: 'true' | 'false';
}

export class ApplyStaffLeaveDto {
  @ApiProperty() @IsUUID() leaveTypeId: string;
  @ApiProperty() @IsDateString({ strict: true }) fromDate: string;
  @ApiProperty() @IsDateString({ strict: true }) toDate: string;
  @ApiPropertyOptional({ description: 'Half a day (from and to must be the same day)' }) @IsOptional() @IsBoolean() halfDay?: boolean;
  @ApiProperty() @IsString() @Length(3, 1000) reason: string;
  @ApiPropertyOptional({ description: 'Apply on behalf of another staff member (HR, school-wide scope)' }) @IsOptional() @IsUUID() staffId?: string;
}

export class ReviewStaffLeaveDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsEnum(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 500) note?: string;
}

export class BalanceQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to you' }) @IsOptional() @IsUUID() staffId?: string;
}

export const STAFF_ATTENDANCE = ['PRESENT', 'ABSENT', 'HALF_DAY', 'ON_LEAVE'] as const;

export class StaffAttendanceEntryDto {
  @ApiProperty() @IsUUID() staffId: string;
  @ApiProperty({ enum: STAFF_ATTENDANCE }) @IsEnum(STAFF_ATTENDANCE) status: (typeof STAFF_ATTENDANCE)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) note?: string;
}

export class MarkStaffAttendanceDto {
  @ApiProperty() @IsDateString({ strict: true }) date: string;
  @ApiProperty({ type: [StaffAttendanceEntryDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => StaffAttendanceEntryDto) entries: StaffAttendanceEntryDto[];
}

export class DateQueryDto {
  @ApiPropertyOptional({ description: 'YYYY-MM-DD, defaults to today' }) @IsOptional() @IsDateString({ strict: true }) date?: string;
}

export class MonthQueryDto {
  @ApiPropertyOptional({ description: 'YYYY-MM, defaults to this month' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
  @ApiPropertyOptional({ description: 'Defaults to you' }) @IsOptional() @IsUUID() staffId?: string;
}
