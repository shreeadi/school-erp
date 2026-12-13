import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class AskDto {
  @ApiProperty({ example: 'What is the difference between speed and velocity?' }) @IsString() @Length(2, 2000) question: string;
  @ApiPropertyOptional({ description: 'Continue this conversation (omit to start a new one)' }) @IsOptional() @IsUUID() conversationId?: string;
}

export class ReindexDto {
  @ApiPropertyOptional({ description: 'Re-index every material, not only new and changed ones' }) @IsOptional() @IsBoolean() force?: boolean;
}
