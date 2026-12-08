import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { ExamsModule } from '../exams/exams.module.js';
import { PortalController } from './portal.controller.js';

@Module({ imports: [AttendanceModule, ExamsModule], controllers: [PortalController] })
export class PortalModule {}
