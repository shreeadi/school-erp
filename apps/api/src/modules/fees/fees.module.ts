import { Module } from '@nestjs/common';
import { FeeInvoicesController } from './fee-invoices.controller.js';
import { FeePaymentsController } from './fee-payments.controller.js';
import { FeeReportsController } from './fee-reports.controller.js';
import { FeeSetupController } from './fee-setup.controller.js';
import { FeesService } from './fees.service.js';
import { RazorpayGateway } from './razorpay.gateway.js';
import { TransportFeesController } from './transport-fees.controller.js';

/** Phase 3: fee structures, invoices, concessions, counter and online (Razorpay) payments, receipts and reports. Phase 7: transport terms and library charges. */
@Module({
  controllers: [FeeSetupController, FeeInvoicesController, FeePaymentsController, FeeReportsController, TransportFeesController],
  providers: [FeesService, RazorpayGateway],
  exports: [FeesService],
})
export class FeesModule {}
