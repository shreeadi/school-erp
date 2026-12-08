import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreatePeriodDto {
  @ApiProperty({ example: 'Period 1' }) @IsString() @Length(1, 40) name: string;
  @ApiProperty({ example: '08:40' }) @Matches(HHMM, { message: 'startTime must be HH:MM' }) startTime: string;
  @ApiProperty({ example: '09:20' }) @Matches(HHMM, { message: 'endTime must be HH:MM' }) endTime: string;
  @ApiProperty() @IsInt() @Min(1) @Max(30) sortOrder: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isBreak?: boolean;
}

export class UpdatePeriodDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40) name?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) startTime?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isBreak?: boolean;
}

export class SetSlotDto {
  @ApiProperty({ minimum: 1, maximum: 7, description: '1 = Monday' }) @IsInt() @Min(1) @Max(7) dayOfWeek: number;
  @ApiProperty() @IsUUID() periodId: string;
  @ApiPropertyOptional({ nullable: true, description: 'null clears the slot' })
  @ValidateIf((o) => o.subjectId !== null) @IsUUID() subjectId: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Defaults to the subject teacher assigned to the section' })
  @IsOptional() @ValidateIf((o) => o.staffId !== null) @IsUUID() staffId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 30) room?: string;
}
