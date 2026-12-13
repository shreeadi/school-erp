import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantDb, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AiClientService } from './ai-client.service.js';
import { AiIndexService } from './ai-index.service.js';
import { AskDto } from './dto.js';

interface Source { n: number; materialId: string; title: string; source: string; excerpt: string }
interface AnswerOut { mode: 'ANSWERED' | 'EXTRACTIVE' | 'NO_MATCH' | 'REFUSED'; answer: string; sources: Source[]; usage: { inputTokens: number; outputTokens: number; model: string } | null }

const DAY_MS = 24 * 3600_000;

/** "Science (Class 7) · Motion: notes", without repeating the chapter when the title already starts with it. */
export function materialLabel(m: { title: string; chapter: string; subject: { name: string }; grade: { name: string } }) {
  const title = m.title.toLowerCase().startsWith(m.chapter.toLowerCase()) ? m.title : `${m.chapter}: ${m.title}`;
  return `${m.subject.name} (${m.grade.name}) · ${title}`;
}
const MESSAGE_SELECT = { id: true, role: true, content: true, sources: true, mode: true, createdAt: true } satisfies Prisma.AiMessageSelect;

/**
 * The study assistant. Students ask about the materials their teachers shared
 * with their section; teachers about the materials of the classes they teach.
 * The API decides which materials the user may read (the same rules as the
 * materials page) and the AI service searches only those.
 */
@ApiTags('AI')
@ApiCookieAuth()
@Controller('ai/assistant')
export class AssistantController {
  constructor(
    private readonly db: TenantDb, private readonly prisma: PrismaService, private readonly scope: AccessScopeService,
    private readonly settings: SchoolSettingsService, private readonly ai: AiClientService, private readonly index: AiIndexService,
  ) {}

  /** Materials the assistant may draw on for this user. */
  private materialWhere(a: SchoolActor): Prisma.StudyMaterialWhereInput {
    if (this.scope.has(a, 'ai.assistant:use', 'ALL')) return {};
    return this.scope.materialWhere(a, 'materials:read');
  }

  private async usedToday(tx: Tx, a: SchoolActor) {
    return tx.aiMessage.count({ where: { userId: a.userId, role: 'USER', createdAt: { gte: new Date(Date.now() - DAY_MS) } } });
  }

  @Get('status')
  @RequirePermissions('ai.assistant:use')
  @ApiOperation({ summary: 'Whether the assistant is on, how many questions are left, and how many materials it can draw on' })
  async status(@CurrentSchoolActor() a: SchoolActor) {
    const cfg = await this.settings.ai(a.schoolId);
    const svc = await this.index.serviceStatus(a);
    return this.db.run(async (tx) => {
      const where = this.materialWhere(a);
      const [materials, indexed, used] = await Promise.all([
        tx.studyMaterial.count({ where }),
        tx.studyMaterial.count({ where: { AND: [where, { aiDocument: { status: 'INDEXED' } }] } }),
        this.usedToday(tx, a),
      ]);
      return {
        enabled: cfg.assistantEnabled, reachable: !!svc, llmConfigured: svc?.llmConfigured ?? false,
        dailyLimit: cfg.assistantDailyLimit, remainingToday: Math.max(0, cfg.assistantDailyLimit - used), materials, indexed,
      };
    });
  }

  @Get('conversations')
  @RequirePermissions('ai.assistant:use')
  @ApiOperation({ summary: 'My recent conversations with the assistant' })
  conversations(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run((tx) => tx.aiConversation.findMany({
      where: { userId: a.userId }, orderBy: { updatedAt: 'desc' }, take: 50,
      select: { id: true, title: true, createdAt: true, updatedAt: true, _count: { select: { messages: true } } },
    }));
  }

  @Get('conversations/:id')
  @RequirePermissions('ai.assistant:use')
  conversation(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(async (tx) => {
      // Conversations are private: even the school admin cannot open another user's.
      const c = await tx.aiConversation.findFirst({
        where: { id, userId: a.userId },
        select: { id: true, title: true, createdAt: true, updatedAt: true, messages: { select: MESSAGE_SELECT, orderBy: { createdAt: 'asc' } } },
      });
      if (!c) throw new NotFoundException('Conversation not found');
      return c;
    });
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  @RequirePermissions('ai.assistant:use')
  async remove(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.run(async (tx) => {
      const r = await tx.aiConversation.deleteMany({ where: { id, userId: a.userId } });
      if (!r.count) throw new NotFoundException('Conversation not found');
    });
  }

  @Post('ask')
  @RequirePermissions('ai.assistant:use')
  @ApiOperation({ summary: 'Ask the study assistant. Answers cite the study materials they draw on.' })
  async ask(@CurrentSchoolActor() a: SchoolActor, @Body() dto: AskDto) {
    const cfg = await this.settings.ai(a.schoolId);
    if (!cfg.assistantEnabled) throw new ForbiddenException('The study assistant is switched off for this school');
    const question = dto.question.trim();
    if (question.length < 2) throw new BadRequestException('Type a question');

    // Everything the request needs from the database, before the (slow) model call.
    const prep = await this.db.run(async (tx) => {
      if ((await this.usedToday(tx, a)) >= cfg.assistantDailyLimit) {
        throw new HttpException(`You have asked ${cfg.assistantDailyLimit} questions in the last 24 hours. Try again later.`, HttpStatus.TOO_MANY_REQUESTS);
      }
      let history: { role: 'user' | 'assistant'; content: string }[] = [];
      if (dto.conversationId) {
        const c = await tx.aiConversation.findFirst({ where: { id: dto.conversationId, userId: a.userId }, select: { id: true } });
        if (!c) throw new NotFoundException('Conversation not found');
        const recent = await tx.aiMessage.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'desc' }, take: 6, select: { role: true, content: true } });
        history = recent.reverse().map((m) => ({ role: m.role === 'USER' ? 'user' : 'assistant', content: m.content }));
      }
      const materials = await tx.studyMaterial.findMany({
        where: this.materialWhere(a), take: 5000,
        select: { id: true, title: true, chapter: true, subject: { select: { name: true } }, grade: { select: { name: true } } },
      });
      const school = await this.prisma.school.findUniqueOrThrow({ where: { id: a.schoolId }, select: { name: true } });
      let audience = 'teachers';
      if (a.studentId) {
        const enr = await tx.enrollment.findFirst({ where: { studentId: a.studentId, status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { section: { select: { grade: { select: { name: true } } } } } });
        audience = enr ? `a student in ${enr.section.grade.name}` : 'a student';
      }
      return { history, materials, schoolName: school.name, audience };
    });

    await this.index.ensureIndexed(a, prep.materials.map((m) => m.id));
    const out = await this.ai.post<AnswerOut>(a, '/v1/assistant/answer', {
      question, history: prep.history, schoolName: prep.schoolName, audience: prep.audience,
      materials: prep.materials.map((m) => ({ id: m.id, title: materialLabel(m) })),
    });

    return this.db.run(async (tx) => {
      const conversationId = dto.conversationId ?? (await tx.aiConversation.create({
        data: { schoolId: a.schoolId, userId: a.userId, title: question.length > 80 ? `${question.slice(0, 77)}…` : question },
      })).id;
      await tx.aiMessage.create({ data: { schoolId: a.schoolId, conversationId, userId: a.userId, role: 'USER', content: question } });
      const reply = await tx.aiMessage.create({
        data: {
          schoolId: a.schoolId, conversationId, userId: a.userId, role: 'ASSISTANT', content: out.answer, mode: out.mode,
          sources: out.sources as unknown as Prisma.InputJsonValue, inputTokens: out.usage?.inputTokens ?? null, outputTokens: out.usage?.outputTokens ?? null,
        },
        select: MESSAGE_SELECT,
      });
      await tx.aiConversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
      return { conversationId, message: reply, remainingToday: Math.max(0, cfg.assistantDailyLimit - (await this.usedToday(tx, a))) };
    });
  }
}
