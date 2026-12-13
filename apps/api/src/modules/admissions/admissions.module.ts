import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module.js';
import { AdmissionsController, PublicAdmissionsController } from './admissions.controller.js';

/** Phase 4: admission enquiries (public form and office), the pipeline, and admitting a student. */
@Module({ imports: [PeopleModule], controllers: [PublicAdmissionsController, AdmissionsController] })
export class AdmissionsModule {}
