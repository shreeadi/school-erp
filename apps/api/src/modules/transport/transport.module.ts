import { FeesModule } from '../fees/fees.module.js';
import { Module } from '@nestjs/common';
import { TransportController } from './transport.controller.js';

/** Phase 4: vehicles, routes and stops, and students' seats on them. */
@Module({ imports: [FeesModule], controllers: [TransportController] })
export class TransportModule {}
