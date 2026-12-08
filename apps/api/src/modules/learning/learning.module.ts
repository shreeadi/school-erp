import { Module } from '@nestjs/common';
import { HomeworkController } from './homework.controller.js';
import { MaterialsController } from './materials.controller.js';

@Module({ controllers: [HomeworkController, MaterialsController] })
export class LearningModule {}
