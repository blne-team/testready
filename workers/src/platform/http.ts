import type { configuredMedia } from '../ai/capabilities'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { requestBodyLimits, type AiCapability, type HostedAccount, type HostedErrorCode } from '@testready/shared'
import type { OidcSettings } from './oidc'
import type { Operation } from './policy'

export interface Bindings extends OidcSettings {
  DB: D1Database
  LESSON_MEDIA?: R2Bucket
  ATTEMPT_START_LIMIT: RateLimit
  SEARCH_LIMIT: RateLimit
  AI_ALLOWED_ENDPOINTS?: string
  AI_CONFIG_ENCRYPTION_KEY?: string
  AI_PROVIDER_KEYS?: string
  LEARNING_AI_LIMIT?: RateLimit
  /** JSON provider and model per media capability; see ai/capabilities.ts. */
  AI_CAPABILITIES?: string
}
export type App = { Bindings: Bindings; Variables: { actor: HostedAccount; operation: Operation; aiCapabilities: AiCapability[]; aiMedia: ReturnType<typeof configuredMedia> } }
export type RequestContext = Context<App>

/** A lowercase RFC 9562 UUID of any version. New ids are UUIDv7 (`newId`), but ids are opaque to validation. */
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const identifier = /^[a-z0-9-]{1,100}$/i

const bodyLimitMarker = Symbol('request body limit')

/**
 * Rejects a request body larger than `maxSize` bytes with 413 and the given error code. A route that lists one replaces
 * the default limit `hostedRoute` applies to every request that can carry a body.
 */
export function requestBodyLimit(maxSize: number, error: HostedErrorCode = 'invalid_request') {
  return Object.assign(bodyLimit({ maxSize, onError: c => c.json({ error }, 413) }), { [bodyLimitMarker]: true })
}

export const defaultBodyLimit = requestBodyLimit(requestBodyLimits.default)

export function hasBodyLimit(handler: object) {
  return Object.hasOwn(handler, bodyLimitMarker)
}

/** Splits rows read with `LIMIT size + 1` into the page and, when more rows follow, the page's last row to continue after. */
export function pageOf<T>(rows: T[], size: number) {
  const page = rows.slice(0, size)
  return { page, last: rows.length > size ? page.at(-1) : undefined }
}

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

/** A trimmed string of at most `max` characters, required unless `allowEmpty`. */
export function trimmedText(value: unknown, max: number, allowEmpty = false) {
  if (typeof value !== 'string') badRequest()
  const text = value.trim()
  if (text.length > max || (!text && !allowEmpty)) badRequest()
  return text
}

export function integer(value: unknown, min: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) badRequest()
  return value
}
