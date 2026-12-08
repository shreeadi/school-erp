import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested,
} from 'class-validator';

export class ExamQueryDto {
  @ApiPropertyOptional({ description: 'Defaults to the current academic year' }) @IsOptional() @IsUUID() academicYearId?: string;
  @ApiPropertyOptional({ description: 'Only papers for this student\'s class' }) @IsOptional() @IsUUID() studentId?: string;
}

export class CreateExamDto {
  @ApiProperty({ example: 'Half-Yearly Examination' }) @IsString() @Length(2, 120) name: string;
  @ApiProperty() @IsUUID() examCategoryId: string;
  @ApiProperty() @IsDateString({ strict: true }) startDate: string;
  @ApiProperty() @IsDateString({ strict: true }) endDate: string;
}

export class UpdateExamDto extends PartialType(CreateExamDto) {
  @ApiPropertyOptional({ description: 'Show the schedule to students and parents' }) @IsOptional() @IsBoolean() schedulePublished?: boolean;
}

export class PaperDto {
  @ApiProperty() @IsUUID() gradeId: string;
  @ApiProperty() @IsUUID() subjectId: string;
  @ApiProperty() @IsDateString({ strict: true }) date: string;
  @ApiProperty({ example: '09:30' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) startTime: string;
  @ApiProperty() @IsInt() @Min(5) @Max(600) durationMins: number;
  @ApiProperty() @IsInt() @Min(1) @Max(1000) maxMarks: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) passingMarks?: number;
}

export class SavePapersDto {
  @ApiProperty({ type: [PaperDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => PaperDto) papers: PaperDto[];
}

export class MarksQueryDto {
  @ApiProperty() @IsUUID() sectionId: string;
}

export class MarkEntryDto {
  @ApiProperty() @IsUUID() studentId: string;
  @ApiPropertyOptional({ nullable: true }) @ValidateIf((o) => !o.isAbsent) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) marks?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAbsent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) remark?: string;
}

export class SaveMarksDto extends MarksQueryDto {
  @ApiProperty({ type: [MarkEntryDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => MarkEntryDto) entries: MarkEntryDto[];
}

export class ResultsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() academicYearId?: string;
}

export class PublishDto {
  @ApiPropertyOptional({ description: 'Publish even if some marks are missing' })
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() force?: boolean;
}
