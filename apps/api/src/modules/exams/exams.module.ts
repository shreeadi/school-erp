import { Module } from '@nestjs/common';
import { ExamsController } from './exams.controller.js';
import { ResultsController } from './results.controller.js';
import { ResultsService } from './results.service.js';

@Module({ controllers: [ExamsController, ResultsController], providers: [ResultsService], exports: [ResultsService] })
export class ExamsModule {}
