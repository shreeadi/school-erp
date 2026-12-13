import { Global, Module } from '@nestjs/common';
import { ChannelSenders } from './channels.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { RemindersService } from './reminders.service.js';

/** Global so any module can raise a notification inside its own transaction. */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [ChannelSenders, NotificationsService, RemindersService],
  exports: [NotificationsService, RemindersService],
})
export class NotificationsModule {}
