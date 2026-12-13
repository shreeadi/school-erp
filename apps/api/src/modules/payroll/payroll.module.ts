import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller.js';
import { PayrollService } from './payroll.service.js';

/** Phase 7: salaries, monthly payroll from staff attendance and leave, payslips. */
@Module({ controllers: [PayrollController], providers: [PayrollService], exports: [PayrollService] })
export class PayrollModule {}
