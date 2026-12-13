import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AiModule } from './modules/ai/ai.module.js';
import { AccessModule } from './modules/access/access.module.js';
import { AcademicsModule } from './modules/academics/academics.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CommunicationModule } from './modules/communication/communication.module.js';
import { ExamsModule } from './modules/exams/exams.module.js';
import { FeesModule } from './modules/fees/fees.module.js';
import { LearningModule } from './modules/learning/learning.module.js';
import { PortalModule } from './modules/portal/portal.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { TimetableModule } from './modules/timetable/timetable.module.js';
import { AdmissionsModule } from './modules/admissions/admissions.module.js';
import { HrModule } from './modules/hr/hr.module.js';
import { LibraryModule } from './modules/library/library.module.js';
import { TransportModule } from './modules/transport/transport.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PayrollModule } from './modules/payroll/payroll.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { PeopleModule } from './modules/people/people.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { SchoolModule } from './modules/school/school.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

/**
 * Modular monolith. Each feature module owns its controllers and services and
 * talks to others only through exported providers, so a module can later be
 * extracted into its own service without rewriting callers.
 */
@Module({
  imports: [
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
    PrismaModule,
    AuditModule,
    AccessModule,
    NotificationsModule,
    AuthModule,
    PlatformModule,
    SchoolModule,
    RolesModule,
    AcademicsModule,
    PeopleModule,
    StorageModule,
    TimetableModule,
    AttendanceModule,
    LearningModule,
    ExamsModule,
    CommunicationModule,
    FeesModule,
    HrModule,
    LibraryModule,
    TransportModule,
    PayrollModule,
    AdmissionsModule,
    PortalModule,
    AiModule,
    JobsModule.register(),
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
