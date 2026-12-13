import { Module } from '@nestjs/common';
import { StaffAttendanceController } from './staff-attendance.controller.js';
import { StaffLeaveController } from './staff-leave.controller.js';

/** Phase 4: staff leave (types, allowances, applications, approvals) and daily staff attendance. */
@Module({ controllers: [StaffLeaveController, StaffAttendanceController] })
export class HrModule {}
