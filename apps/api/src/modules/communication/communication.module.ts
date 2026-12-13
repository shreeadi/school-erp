import { Module } from '@nestjs/common';
import { AnnouncementsController } from './announcements.controller.js';
import { StudentLeaveController } from './student-leave.controller.js';

@Module({ controllers: [AnnouncementsController, StudentLeaveController] })
export class CommunicationModule {}
