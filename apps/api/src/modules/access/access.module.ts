import { Global, Module } from '@nestjs/common';
import { AccessScopeService } from './access-scope.service.js';
import { AccessService } from './access.service.js';
import { SchoolSettingsService } from './school-settings.service.js';

@Global()
@Module({ providers: [AccessService, AccessScopeService, SchoolSettingsService], exports: [AccessService, AccessScopeService, SchoolSettingsService] })
export class AccessModule {}
