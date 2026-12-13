import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { HomeworkController } from './homework.controller.js';
import { MaterialsController } from './materials.controller.js';

@Module({ imports: [AiModule], controllers: [HomeworkController, MaterialsController] })
export class LearningModule {}
