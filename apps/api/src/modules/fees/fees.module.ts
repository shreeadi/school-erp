import { Module } from '@nestjs/common';
import { FeeInvoicesController } from './fee-invoices.controller.js';
import { FeePaymentsController } from './fee-payments.controller.js';
import { FeeReportsController } from './fee-reports.controller.js';
import { FeeSetupController } from './fee-setup.controller.js';
import { FeesService } from './fees.service.js';
import { RazorpayGateway } from './razorpay.gateway.js';

/** Phase 3: fee structures, invoices, concessions, counter and online (Razorpay) payments, receipts and reports. */
@Module({
  controllers: [FeeSetupController, FeeInvoicesController, FeePaymentsController, FeeReportsController],
  providers: [FeesService, RazorpayGateway],
  exports: [FeesService],
})
export class FeesModule {}
