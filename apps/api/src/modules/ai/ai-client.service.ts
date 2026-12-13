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

@Injectable()
export class AiClientService {
  signContext(actor: SchoolActor, ttlSeconds = 30): string {
    return signTenantContext({ schoolId: actor.schoolId, userId: actor.userId, roles: actor.roles, exp: Math.floor(Date.now() / 1000) + ttlSeconds }, loadConfig().aiServiceToken);
  }

  async get<T>(actor: SchoolActor, path: string): Promise<T> {
    const cfg = loadConfig();
    const res = await fetch(`${cfg.aiServiceUrl}${path}`, {
      headers: { authorization: `Bearer ${cfg.aiServiceToken}`, 'x-tenant-context': this.signContext(actor) },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!res?.ok) throw new ServiceUnavailableException('AI service unavailable');
    return (await res.json()) as T;
  }
}
