import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

export class CreateVehicleDto {
  @ApiProperty({ example: 'KA01AB1234' }) @Transform(upper) @IsString() @Matches(/^[A-Z0-9 -]{4,15}$/) registrationNumber: string;
  @ApiProperty() @IsInt() @Min(1) @Max(200) capacity: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) driverName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\+?[0-9 -]{8,16}$/) driverPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) attendantName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\+?[0-9 -]{8,16}$/) attendantPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) insuranceValidTill?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) fitnessValidTill?: string;
}

export class UpdateVehicleDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(200) capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) driverName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\+?[0-9 -]{8,16}$/) driverPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) attendantName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\+?[0-9 -]{8,16}$/) attendantPhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) insuranceValidTill?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) fitnessValidTill?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class StopDto {
  @ApiPropertyOptional({ description: 'An existing stop to keep (leave out for a new stop)' }) @IsOptional() @IsUUID() id?: string;
  @ApiProperty() @IsString() @Length(2, 120) name: string;
  @ApiPropertyOptional({ example: '07:20' }) @IsOptional() @Matches(TIME) pickupTime?: string;
  @ApiPropertyOptional({ example: '15:10' }) @IsOptional() @Matches(TIME) dropTime?: string;
  @ApiPropertyOptional({ description: 'Fee per transport term for this stop, in paise. Leave out to use the route fee.', nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(10_000_000) termFeePaise?: number | null;
}

export class CreateRouteDto {
  @ApiProperty({ example: 'R1' }) @Transform(upper) @IsString() @Matches(/^[A-Z0-9-]{1,10}$/) code: string;
  @ApiProperty() @IsString() @Length(2, 100) name: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleId?: string;
  @ApiPropertyOptional({ description: 'Fee per transport term, in paise' }) @IsOptional() @IsInt() @Min(0) @Max(10_000_000) termFeePaise?: number;
  @ApiPropertyOptional({ type: [StopDto], description: 'Stops in order' }) @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => StopDto) stops?: StopDto[];
}

export class UpdateRouteDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() vehicleId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Fee per transport term, in paise' }) @IsOptional() @IsInt() @Min(0) @Max(10_000_000) termFeePaise?: number;
}

export class ReplaceStopsDto {
  @ApiProperty({ type: [StopDto], description: 'The full list of stops, in order. Stops left out are removed.' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => StopDto) stops: StopDto[];
}

export class AssignDto {
  @ApiProperty() @IsUUID() studentId: string;
  @ApiProperty() @IsUUID() routeId: string;
  @ApiProperty() @IsUUID() stopId: string;
}

export class RiderQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() routeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sectionId?: string;
}
