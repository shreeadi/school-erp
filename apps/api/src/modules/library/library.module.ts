import { FeesModule } from '../fees/fees.module.js';
import { Module } from '@nestjs/common';
import { LibraryController } from './library.controller.js';

/** Phase 4: library catalogue, copies, issue and return, renewals and fines. */
@Module({ imports: [FeesModule], controllers: [LibraryController] })
export class LibraryModule {}
