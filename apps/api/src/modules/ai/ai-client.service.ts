import { createHmac } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { SchoolActor } from '../../common/request-context.js';
import { loadConfig } from '../../config/env.js';

/**
 * Calls the Python AI service on behalf of a signed-in user. The tenant
 * context is signed here, from the server-side session, so the AI service can
 * trust the school id without ever seeing a browser request.
 */
export interface TenantContextPayload { schoolId: string; userId: string; roles: string[]; exp: number }

/**
 * `base64url(JSON payload) + "." + base64url(HMAC-SHA256(body, secret))`. The AI
 * service verifies exactly this format; services/ai/tests/fixtures holds a token
 * both test suites check against.
 */
export function signTenantContext(payload: TenantContextPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify({ schoolId: payload.schoolId, userId: payload.userId, roles: payload.roles, exp: payload.exp })).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** A non-2xx answer from the AI service. 5xx surfaces as 503 to the browser. */
export class AiServiceError extends ServiceUnavailableException {
  constructor(readonly upstreamStatus: number, message: string) {
    super(message);
  }
}

@Injectable()
export class AiClientService {
  signContext(actor: SchoolActor, ttlSeconds = 30): string {
    return signTenantContext({ schoolId: actor.schoolId, userId: actor.userId, roles: actor.roles, exp: Math.floor(Date.now() / 1000) + ttlSeconds }, loadConfig().aiServiceToken);
  }

  async get<T>(actor: SchoolActor, path: string): Promise<T> {
    return this.call<T>(actor, 'GET', path, undefined, 10_000);
  }

  /** POSTs JSON. Long calls (a model answer, indexing a large file) get a longer timeout. */
  async post<T>(actor: SchoolActor, path: string, body: unknown, timeoutMs = 90_000): Promise<T> {
    return this.call<T>(actor, 'POST', path, body, timeoutMs);
  }

  private async call<T>(actor: SchoolActor, method: string, path: string, body: unknown, timeoutMs: number): Promise<T> {
    const cfg = loadConfig();
    const res = await fetch(`${cfg.aiServiceUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.aiServiceToken}`,
        // Signed per call, valid for as long as the call may take.
        'x-tenant-context': this.signContext(actor, Math.min(55, Math.ceil(timeoutMs / 1000) + 5)),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => null);
    if (!res) throw new ServiceUnavailableException('AI service unavailable');
    if (!res.ok) {
      const detail = await res.json().then((j: unknown) => { const d = (j as { detail?: unknown } | null)?.detail; return typeof d === 'string' ? d : null; }).catch(() => null);
      throw new AiServiceError(res.status, detail ?? 'AI service unavailable');
    }
    return (await res.json()) as T;
  }
}
