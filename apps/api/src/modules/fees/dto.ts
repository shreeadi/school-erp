import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../common/pagination.js';

/** ₹1 crore, in paise: a sanity cap on any single amount. */
const MAX_PAISE = 1_000_000_000;

export class CreateFeeHeadDto {
  @ApiProperty({ example: 'Tuition fee' }) @IsString() @Length(2, 80) name: string;
  @ApiProperty({ example: 'TUITION' }) @Matches(/^[A-Za-z0-9_-]{2,20}$/) code: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) description?: string;
}

export class UpdateFeeHeadDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 300) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class InstallmentLineDto {
  @ApiProperty() @IsUUID() feeHeadId: string;
  @ApiProperty({ example: 1250000, description: 'Paise (₹12,500 = 1250000)' }) @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise: number;
}

export class InstallmentDto {
  @ApiProperty({ example: 'Term 1' }) @IsString() @Length(1, 60) name: string;
  @ApiProperty({ example: '2026-04-10' }) @IsDateString({ strict: true }) dueDate: string;
  @ApiProperty({ type: [InstallmentLineDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => InstallmentLineDto) lines: InstallmentLineDto[];
}

export class FeeStructureBodyDto {
  @ApiProperty({ example: 'Annual fees' }) @IsString() @Length(2, 80) name: string;
  @ApiPropertyOptional({ description: 'Flat late fee in paise, charged once per overdue installment' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) lateFeePaise?: number;
  @ApiPropertyOptional({ description: 'Days after the due date before the late fee applies' }) @IsOptional() @IsInt() @Min(0) @Max(365) lateFeeGraceDays?: number;
  @ApiProperty({ type: [InstallmentDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => InstallmentDto) installments: InstallmentDto[];
}

export class CreateFeeStructureDto extends FeeStructureBodyDto {
  @ApiProperty() @IsUUID() academicYearId: string;
  @ApiProperty() @IsUUID() gradeId: string;
}

export class StructureQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() gradeId?: string;
}

export class CreateConcessionDto {
  @ApiProperty() @IsUUID() studentId: string;
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional({ description: 'Only this fee head; leave empty for every head' }) @IsOptional() @IsUUID() feeHeadId?: string;
  @ApiProperty({ enum: ['PERCENT', 'AMOUNT'] }) @IsEnum(['PERCENT', 'AMOUNT']) type: 'PERCENT' | 'AMOUNT';
  @ApiProperty({ description: 'PERCENT: 1-100. AMOUNT: paise off each installment.' }) @IsInt() @Min(1) @Max(MAX_PAISE) value: number;
  @ApiProperty({ example: 'Sibling concession' }) @IsString() @Length(3, 300) reason: string;
}

export class ConcessionQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() academicYearId?: string;
}

export const INVOICE_STATUSES = ['DUE', 'PARTIAL', 'PAID', 'CANCELLED'] as const;

export class InvoiceQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sectionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() gradeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional({ enum: INVOICE_STATUSES }) @IsOptional() @IsEnum(INVOICE_STATUSES) status?: (typeof INVOICE_STATUSES)[number];
  @ApiPropertyOptional({ description: 'Only unpaid invoices past their due date' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() overdue?: boolean;
  @ApiPropertyOptional({ description: 'Student name or admission number' }) @IsOptional() @IsString() @Length(1, 100) search?: string;
}

export class CancelInvoiceDto {
  @ApiProperty() @IsString() @Length(3, 300) reason: string;
}

export const OFFLINE_METHODS = ['CASH', 'CHEQUE', 'BANK_TRANSFER', 'UPI', 'CARD'] as const;

export class OfflinePaymentDto {
  @ApiProperty({ description: 'Paise' }) @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise: number;
  @ApiProperty({ enum: OFFLINE_METHODS }) @IsIn(OFFLINE_METHODS) method: (typeof OFFLINE_METHODS)[number];
  @ApiPropertyOptional({ description: 'Cheque number or bank/UPI reference. Required for cheques and bank transfers.' }) @IsOptional() @IsString() @Length(2, 80) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 300) note?: string;
  @ApiPropertyOptional({ description: 'Date the money was received (defaults to today, never in the future)' }) @IsOptional() @IsDateString({ strict: true }) paidOn?: string;
}

export class VerifyPaymentDto {
  @ApiProperty() @IsString() @Matches(/^order_[A-Za-z0-9]{6,40}$/) razorpayOrderId: string;
  @ApiProperty() @IsString() @Matches(/^pay_[A-Za-z0-9]{6,40}$/) razorpayPaymentId: string;
  @ApiProperty() @IsString() @Matches(/^[0-9a-f]{64}$/) razorpaySignature: string;
}

export class RefundDto {
  @ApiProperty() @IsString() @Length(3, 300) reason: string;
}

export class PaymentQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) to?: string;
  @ApiPropertyOptional({ enum: [...OFFLINE_METHODS, 'ONLINE'] }) @IsOptional() @IsIn([...OFFLINE_METHODS, 'ONLINE']) method?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() studentId?: string;
  @ApiPropertyOptional({ enum: ['SUCCESS', 'REFUNDED'] }) @IsOptional() @IsIn(['SUCCESS', 'REFUNDED']) status?: 'SUCCESS' | 'REFUNDED';
}

export class ReportQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
}

// ───────── Phase 7: transport fee terms ─────────
export class CreateTransportTermDto {
  @ApiProperty({ example: 'Term 1 (Apr–Sep)' }) @IsString() @Length(2, 80) name: string;
  @ApiProperty({ example: '2026-04-15' }) @IsDateString() dueDate: string;
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional({ description: 'Flat late fee in paise' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) lateFeePaise?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(365) lateFeeGraceDays?: number;
}

export class TransportTermQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
}
