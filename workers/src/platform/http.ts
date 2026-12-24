import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { requestBodyLimits, type AgentAccess, type HostedAccount, type HostedErrorCode } from '@testready/shared'
import type { Operation } from './policy'

export interface Bindings {
  /** The site's origin, such as `https://learn.example.com`: the only origin the API answers, and its passkeys' domain. */
  APP_ORIGIN: string
  DB: D1Database
  /** The private R2 bucket of every stored file; see platform/stored-objects.ts. */
  FILES: R2Bucket
  ATTEMPT_START_LIMIT: RateLimit
  SEARCH_LIMIT: RateLimit
  AI_ALLOWED_ENDPOINTS?: string
  /** Seals the secrets the site stores in D1; see platform/secrets.ts. */
  CONFIG_ENCRYPTION_KEY?: string
  /** Browser Run, which takes the pictures agents see their lessons in; without it they see none. */
  BROWSER?: BrowserRun
  /** The per-account burst limit on AI requests: tutor turns, grading, generation, speech and provider tests. */
  LEARNING_AI_LIMIT: RateLimit
  /** The OAuth library's store of agent clients, grants and tokens. */
  OAUTH_KV: KVNamespace
  /** The OAuth library's helpers for the consent flow, which it provides to the app. */
  OAUTH_PROVIDER: OAuthHelpers
}
/** The account a request acts for; `agentAccess` is what an agent's session may do, and null for a browser's session. */
export type Actor = HostedAccount & { agentAccess: AgentAccess | null }
/** Request variables; `ai/capabilities.ts` adds the site's media capabilities, read once a route needs them (`aiMedia`), to Hono's `ContextVariableMap`. */
export type App = { Bindings: Bindings; Variables: { actor: Actor; operation: Operation } }
export type RequestContext = Context<App>

/**
 * Answers a request with the error `code` (one of `hostedErrorCodes`, which the type checks) and its HTTP `status`; a
 * client that can recover reads what it needs from `details`, such as the record as it is now.
 */
export function fail<S extends ContentfulStatusCode>(c: Context, code: HostedErrorCode, status: S, details: object = {}) {
  return c.json({ ...details, error: code }, status)
}

const bodyLimitMarker = Symbol('request body limit')

/**
 * Rejects a request body larger than `maxSize` bytes with 413 and the given error code; a code of its own (such as
 * `lesson_too_large`) also names the limit (`maxBytes`), so the client can say what fits. A route that lists one replaces
 * the default limit `hostedRoute` applies to every request that can carry a body.
 */
export function requestBodyLimit(maxSize: number, error: HostedErrorCode = 'invalid_request') {
  const details = error === 'invalid_request' ? {} : { maxBytes: maxSize }
  return Object.assign(bodyLimit({ maxSize, onError: c => fail(c, error, 413, details) }), { [bodyLimitMarker]: true })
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

/** A stored file's key holds other bytes than a request stores under it; `errorBody` answers `stored_file_conflict`. */
export class StoredFileConflict extends Error {
  constructor() { super('The key holds other bytes') }
}

/**
 * Content past a limit the shared contract names, refused with the error `code` that names it (such as
 * `material_locator_too_long`) rather than `invalid_request`: a body schema's refinement raises it (`refusedAs`), and
 * `errorBody` answers it with 400.
 */
export class LimitRefusal extends Error {
  constructor(readonly code: HostedErrorCode) { super(`Content past ${code}`) }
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
 * The status and error code that answer an unexpected failure, which is logged here: a malformed request is 400, content
 * past a named limit 400 with that limit's code, an AI
 * request that reached a limit its own code, a stored file's key that holds other bytes 409, an AI provider failure 502,
 * a transient storage failure 503 (the client may retry), anything else 500. The app's error handler answers with it, and a stream that fails after its response started sends it as its last event.
 */
export function errorBody(c: RequestContext, error: unknown): { status: 400 | 409 | 429 | 500 | 502 | 503; error: HostedErrorCode } {
  if (error instanceof HTTPException && error.status === 400) return { status: 400, error: 'invalid_request' }
  if (error instanceof AiLimitError) return { status: error.status, error: error.code }
  if (error instanceof LimitRefusal) return { status: 400, error: error.code }
  if (error instanceof StoredFileConflict) return { status: 409, error: 'stored_file_conflict' }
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

/** A page's bounds: at most `count` rows, and rows while they start within `bytes` of the page's start (so at least one). */
export interface PageBounds { count: number; bytes: number }

/**
 * SQL reading a page of a list by count and bytes, whose work stays bounded however long the list is: `rows` is a SELECT
 * of the rows after the page's cursor ending in its ORDER BY, with a `size` column (each row's bytes, as
 * `length(CAST(… AS BLOB))` counts them); `order` orders by its columns again. It reads at most `count + 1` of them and
 * answers the page's rows with one more when a next page follows, each with its `page_start`. Read it with `bytePageOf`.
 */
export const bytePage = (rows: string, order: string, { count, bytes }: PageBounds) => `SELECT * FROM (
    SELECT ranked.*, LAG(page_start, 1, 0) OVER (ORDER BY ${order}) AS before_start FROM (
      SELECT bounded.*, SUM(bounded.size) OVER (ORDER BY ${order} ROWS UNBOUNDED PRECEDING) - bounded.size AS page_start
      FROM (${rows} LIMIT ${count + 1}) bounded) ranked)
  WHERE before_start < ${bytes} ORDER BY ${order}`

/** Splits the rows a `bytePage` read into the page and, when more rows follow, the page's last row to continue after. */
export function bytePageOf<T extends { page_start: number }>(rows: T[], { count, bytes }: PageBounds) {
  const page = rows.filter(row => row.page_start < bytes).slice(0, count)
  return { page, last: rows.length > page.length ? page.at(-1) : undefined }
}

export function badRequest(): never {
  throw new HTTPException(400)
}
