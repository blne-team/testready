import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { requestBodyLimits, type AgentAccess, type AiCapability, type HostedAccount, type HostedErrorCode } from '@testready/shared'
import type { Operation } from './policy'

export interface Bindings {
  /** The site's origin, such as `https://learn.example.com`: the only origin the API answers, and its passkeys' domain. */
  APP_ORIGIN: string
  DB: D1Database
  LECTURE_RECORDINGS: R2Bucket
  /** Original documents of study materials, such as slide decks. */
  MATERIAL_DOCUMENTS: R2Bucket
  BOARD_MEDIA: R2Bucket
  QUESTION_MEDIA: R2Bucket
  ATTEMPT_START_LIMIT: RateLimit
  SEARCH_LIMIT: RateLimit
  AI_ALLOWED_ENDPOINTS?: string
  /** Seals the secrets the site stores in D1; see platform/secrets.ts. */
  CONFIG_ENCRYPTION_KEY?: string
  AI_PROVIDER_KEYS?: string
  /** The per-account burst limit on AI requests: tutor turns, grading, generation, speech and provider tests. */
  LEARNING_AI_LIMIT: RateLimit
  /** JSON provider and model per media capability; see ai/capabilities.ts. */
  AI_CAPABILITIES?: string
  /** The OAuth library's store of agent clients, grants and tokens. */
  OAUTH_KV: KVNamespace
  /** The OAuth library's helpers for the consent flow, which it provides to the app. */
  OAUTH_PROVIDER: OAuthHelpers
}
/** The account a request acts for; `agentAccess` is what an agent's session may do, and null for a browser's session. */
export type Actor = HostedAccount & { agentAccess: AgentAccess | null }
/** Request variables; `ai/capabilities.ts` adds the deployment's media providers (`aiMedia`) to Hono's `ContextVariableMap`. */
export type App = { Bindings: Bindings; Variables: { actor: Actor; operation: Operation; aiCapabilities: AiCapability[] } }
export type RequestContext = Context<App>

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

/** A request to an AI provider failed; `status` is the provider's HTTP status, when it answered. */
export class AiProviderError extends Error {
  constructor(readonly status?: number) {
    super('AI provider request failed')
  }
}

const aiLimitStatus = { ai_daily_limit: 429, tutor_reply_limit: 502 } as const

/**
 * An AI request reached a limit before it answered: the learner's daily allowance, or the steps and output budget of one
 * tutor reply.
 */
export class AiLimitError extends Error {
  readonly status: (typeof aiLimitStatus)[keyof typeof aiLimitStatus]
  constructor(readonly code: keyof typeof aiLimitStatus) {
    super(`AI request reached ${code}`)
    this.status = aiLimitStatus[code]
  }
}

// D1 reports these transient conditions in the error message; the request can succeed when retried.
// https://developers.cloudflare.com/d1/best-practices/retry-queries/
const retryableStorageErrors = ['Network connection lost', 'storage caused object to be reset', 'reset because its code was updated', 'D1 DB is overloaded']

/**
 * The status and error code that answer an unexpected failure, which is logged here: a malformed request is 400, an AI
 * request that reached a limit its own code, an AI provider failure 502, a transient storage failure 503 (the client may
 * retry), anything else 500. The app's error
 * handler answers with it, and a stream that fails after its response started sends it as its last event.
 */
export function errorBody(c: RequestContext, error: unknown): { status: 400 | 429 | 500 | 502 | 503; error: HostedErrorCode } {
  if (error instanceof HTTPException && error.status === 400) return { status: 400, error: 'invalid_request' }
  if (error instanceof AiLimitError) return { status: error.status, error: error.code }
  const requestId = c.req.header('CF-Ray')
  if (error instanceof AiProviderError) {
    console.warn('TestReady inference failed', { operation: c.get('operation'), providerStatus: error.status, requestId })
    return { status: 502, error: 'ai_completion_failed' }
  }
  const failed = error instanceof Error ? error : new Error(String(error))
  // The route pattern, not the URL, so identifiers and query strings stay out of the log.
  const failure = { method: c.req.method, route: c.req.routePath, requestId, error: failed.name, message: failed.message }
  if (retryableStorageErrors.some(text => failed.message.includes(text))) {
    console.warn('TestReady storage unavailable', failure)
    return { status: 503, error: 'service_unavailable' }
  }
  console.error('TestReady request failed', failure)
  return { status: 500, error: 'internal_error' }
}

/** Splits rows read with `LIMIT size + 1` into the page and, when more rows follow, the page's last row to continue after. */
export function pageOf<T>(rows: T[], size: number) {
  const page = rows.slice(0, size)
  return { page, last: rows.length > size ? page.at(-1) : undefined }
}

export function badRequest(): never {
  throw new HTTPException(400)
}
