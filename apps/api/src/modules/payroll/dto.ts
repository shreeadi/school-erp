import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const MAX_PAISE = 100_000_000_00; // ₹10 crore

export class SalaryLineDto {
  @ApiProperty({ enum: ['EARNING', 'DEDUCTION'] }) @IsEnum(['EARNING', 'DEDUCTION']) kind: 'EARNING' | 'DEDUCTION';
  @ApiProperty({ example: 'House rent allowance' }) @IsString() @Length(2, 60) name: string;
  @ApiPropertyOptional({ description: 'Fixed monthly amount in paise (give this or percentOfBasic)' })
  @ValidateIf((o) => o.percentOfBasic === undefined || o.percentOfBasic === null) @IsInt() @Min(0) @Max(MAX_PAISE) amountPaise?: number | null;
  @ApiPropertyOptional({ description: 'Percentage of basic, e.g. 12 for provident fund' })
  @ValidateIf((o) => o.amountPaise === undefined || o.amountPaise === null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) percentOfBasic?: number | null;
}

export class SalaryDto {
  @ApiProperty({ description: 'Monthly basic pay in paise' }) @IsInt() @Min(0) @Max(MAX_PAISE) basicPaise: number;
  @ApiProperty() @IsDateString({ strict: true }) effectiveFrom: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) bankName?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[0-9]{6,20}$/, { message: 'bankAccount must be 6 to 20 digits' }) bankAccount?: string;
  @ApiPropertyOptional({ example: 'SBIN0001234' }) @IsOptional() @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'ifsc must look like SBIN0001234' }) ifsc?: string;
  @ApiPropertyOptional({ example: 'ABCDE1234F' }) @IsOptional() @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'pan must look like ABCDE1234F' }) pan?: string;
  @ApiProperty({ type: [SalaryLineDto] }) @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SalaryLineDto) lines: SalaryLineDto[];
}

export class CreateRunDto {
  @ApiProperty({ example: '2026-11' }) @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month: string;
}

export class AdjustmentDto {
  @ApiProperty({ enum: ['EARNING', 'DEDUCTION'] }) @IsEnum(['EARNING', 'DEDUCTION']) kind: 'EARNING' | 'DEDUCTION';
  @ApiProperty({ example: 'Exam duty allowance' }) @IsString() @Length(2, 60) name: string;
  @ApiProperty() @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise: number;
}

export class AdjustPayslipDto {
  @ApiProperty({ type: [AdjustmentDto], description: 'One-off lines for this month; replaces earlier adjustments' })
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => AdjustmentDto) adjustments: AdjustmentDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class PayRunDto {
  @ApiPropertyOptional({ description: 'Bank batch or transfer reference' }) @IsOptional() @IsString() @Length(1, 100) reference?: string;
}
