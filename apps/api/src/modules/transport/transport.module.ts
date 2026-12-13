import { Module } from '@nestjs/common';
import { TransportController } from './transport.controller.js';

/** Phase 4: vehicles, routes and stops, and students' seats on them. */
@Module({ controllers: [TransportController] })
export class TransportModule {}
