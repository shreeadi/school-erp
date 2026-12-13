import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb } from '../../prisma/tenant-db.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AiClientService } from './ai-client.service.js';

/** Bump to re-index every material after a change to how materials are described to the AI service. */
const INDEX_VERSION = 1;

const MATERIAL_FOR_INDEX = {
  id: true, title: true, chapter: true, description: true, linkUrl: true,
  grade: { select: { name: true } },
  subject: { select: { name: true } },
  files: { select: { originalName: true, contentType: true, sha256: true, storageKey: true }, orderBy: { createdAt: 'asc' } },
  aiDocument: { select: { status: true, sourceHash: true, embeddingModel: true } },
} satisfies Prisma.StudyMaterialSelect;

type MaterialForIndex = Prisma.StudyMaterialGetPayload<{ select: typeof MATERIAL_FOR_INDEX }>;

export interface IndexOutcome { materialId: string; status: 'INDEXED' | 'FAILED'; chunkCount?: number; error?: string }

/** Identifies the content that was indexed: a change to the text or files means the index is stale. */
export function materialSourceHash(m: Pick<MaterialForIndex, 'title' | 'chapter' | 'description' | 'linkUrl' | 'files'>): string {
  return createHash('sha256').update(JSON.stringify({
    v: INDEX_VERSION, title: m.title, chapter: m.chapter, description: m.description ?? null, linkUrl: m.linkUrl ?? null,
    files: m.files.map((f) => f.sha256).sort(),
  })).digest('hex');
}

/**
 * Whether a material's index is missing or out of date: its content changed, or
 * it was embedded by another model than the AI service uses now. A failed
 * attempt at the same content is not retried automatically.
 */
export function needsIndex(m: MaterialForIndex, opts: { force?: boolean; embeddingModel?: string | null } = {}): boolean {
  if (opts.force || !m.aiDocument) return true;
  if (m.aiDocument.sourceHash !== materialSourceHash(m)) return true;
  return m.aiDocument.status === 'INDEXED' && !!opts.embeddingModel && m.aiDocument.embeddingModel !== opts.embeddingModel;
}

export interface AiServiceStatus { llmConfigured: boolean; model: string | null; embeddingModel: string }

/**
 * Keeps the AI service's search index (ai_documents, ai_chunks) in step with
 * study materials. The API reads each material's files from storage and sends
 * them to the AI service, which extracts the text, chunks and embeds it.
 */
@Injectable()
export class AiIndexService {
  private readonly log = new Logger('AiIndex');

  constructor(private readonly db: TenantDb, private readonly storage: StorageService, private readonly ai: AiClientService) {}

  private statusCache: { at: number; value: AiServiceStatus } | null = null;

  /** What the AI service runs with (cached for a minute). Null when it cannot be reached. */
  async serviceStatus(actor: SchoolActor): Promise<AiServiceStatus | null> {
    if (this.statusCache && Date.now() - this.statusCache.at < 60_000) return this.statusCache.value;
    const value = await this.ai.get<AiServiceStatus>(actor, '/v1/status').catch(() => null);
    if (value) this.statusCache = { at: Date.now(), value };
    return value;
  }

  async indexOne(actor: SchoolActor, m: MaterialForIndex): Promise<IndexOutcome> {
    const files = [];
    for (const f of m.files) {
      // Images and spreadsheets carry no text the assistant can use; skip downloading them.
      if (!/\.(pdf|docx|pptx|txt|md)$/i.test(f.originalName)) continue;
      const data = await this.storage.read(f.storageKey).catch(() => null);
      if (data) files.push({ name: f.originalName, contentType: f.contentType, dataBase64: data.toString('base64') });
    }
    try {
      const r = await this.ai.post<{ status: 'INDEXED'; chunkCount: number }>(actor, '/v1/documents/index', {
        materialId: m.id, title: m.title, chapter: m.chapter, subject: m.subject.name, grade: m.grade.name,
        description: m.description, linkUrl: m.linkUrl, sourceHash: materialSourceHash(m), files,
      }, 120_000);
      return { materialId: m.id, status: 'INDEXED', chunkCount: r.chunkCount };
    } catch (e) {
      this.log.warn(`indexing material ${m.id} failed: ${(e as Error).message}`);
      return { materialId: m.id, status: 'FAILED', error: (e as Error).message };
    }
  }

  private load(actor: SchoolActor, where: Prisma.StudyMaterialWhereInput, take: number) {
    return this.db.runFor(actor.schoolId, (tx) => tx.studyMaterial.findMany({ where, select: MATERIAL_FOR_INDEX, orderBy: { createdAt: 'asc' }, take }));
  }

  /** Indexes one material now (after a teacher shares or edits it). Never throws. */
  async indexMaterial(actor: SchoolActor, materialId: string): Promise<IndexOutcome | null> {
    try {
      const [m] = await this.load(actor, { id: materialId }, 1);
      return m ? await this.indexOne(actor, m) : null;
    } catch (e) {
      this.log.warn(`indexing material ${materialId} failed: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * Makes sure the given materials are indexed before a search: indexes up to
   * `max` stale ones (the rest are searched as they are).
   */
  async ensureIndexed(actor: SchoolActor, materialIds: string[], max = 25): Promise<number> {
    if (!materialIds.length) return 0;
    const ms = await this.load(actor, { id: { in: materialIds } }, 5000);
    const embeddingModel = (await this.serviceStatus(actor))?.embeddingModel;
    const stale = ms.filter((m) => needsIndex(m, { embeddingModel })).slice(0, max);
    for (const m of stale) await this.indexOne(actor, m);
    return stale.length;
  }

  /** Indexes every material that needs it (or all, with force), up to `max` per call. */
  async reindex(actor: SchoolActor, opts: { force?: boolean; max?: number } = {}) {
    const ms = await this.load(actor, {}, 5000);
    const embeddingModel = (await this.serviceStatus(actor))?.embeddingModel;
    const todo = ms.filter((m) => needsIndex(m, { force: opts.force, embeddingModel }));
    const batch = todo.slice(0, opts.max ?? 500);
    const results: IndexOutcome[] = [];
    for (const m of batch) results.push(await this.indexOne(actor, m));
    return {
      attempted: batch.length,
      indexed: results.filter((r) => r.status === 'INDEXED').length,
      failed: results.filter((r) => r.status === 'FAILED').map((r) => ({ materialId: r.materialId, error: r.error })),
      remaining: todo.length - batch.length,
    };
  }
}
