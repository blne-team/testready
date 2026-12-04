import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AiCapability } from '../../../packages/shared/src/hosted-ai'
import type { HostedAccount } from '../../../packages/shared/src/saas'
import type { OidcSettings } from './oidc'
import type { Operation } from './policy'

export interface Bindings extends OidcSettings {
  DB: D1Database
  LESSON_MEDIA?: R2Bucket
  ATTEMPT_START_LIMIT: RateLimit
  SEARCH_LIMIT: RateLimit
  AI?: Ai
  AI_MODEL?: string
  AI_ALLOWED_ENDPOINTS?: string
  AI_CONFIG_ENCRYPTION_KEY?: string
  AI_PROVIDER_KEYS?: string
  LEARNING_AI_LIMIT?: RateLimit
  /** JSON provider and model per media capability; see ai/capabilities.ts. */
  AI_CAPABILITIES?: string
}
export type App = { Bindings: Bindings; Variables: { actor: HostedAccount; operation: Operation; aiCapabilities: AiCapability[] } }
export type RequestContext = Context<App>

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const identifier = /^[a-z0-9-]{1,100}$/i

export function badRequest(): never {
  throw new HTTPException(400)
}

export function fields(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) badRequest()
  return value as Record<string, unknown>
}

export async function payload(c: RequestContext) {
  if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== 'application/json') badRequest()
  return fields(await c.req.json().catch(badRequest))
}

export function textField(value: unknown, pattern: RegExp) {
  if (typeof value !== 'string' || !pattern.test(value)) badRequest()
  return value
}

export function integer(value: unknown, min: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) badRequest()
  return value
}
