import { Controller, Get, Module } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import { AiClientService } from './ai-client.service.js';
import { AiIndexService } from './ai-index.service.js';
import { AnalyticsService } from './analytics.service.js';
import { AssistantController } from './assistant.controller.js';
import { AiAdminController } from './documents.controller.js';
import { InsightsController } from './insights.controller.js';
import { InsightsService } from './insights.service.js';

@ApiTags('AI')
@ApiCookieAuth()
@Controller('ai')
class AiController {
  constructor(private readonly ai: AiClientService) {}

  @Get('status')
  @ApiOperation({ summary: 'Checks the AI service is reachable and confined to the caller\'s school' })
  status(@CurrentSchoolActor() actor: SchoolActor) {
    return this.ai.get<{ schoolId: string; visibleSchools: number }>(actor, '/v1/context').then((r) => ({
      reachable: true, schoolId: r.schoolId, isolated: r.schoolId === actor.schoolId && r.visibleSchools <= 1,
    }));
  }
}

@Module({
  controllers: [AiController, AssistantController, InsightsController, AiAdminController],
  providers: [AiClientService, AiIndexService, InsightsService, AnalyticsService],
  exports: [AiClientService, AiIndexService],
})
export class AiModule {}
