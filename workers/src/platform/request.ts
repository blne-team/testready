import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { findLocale, uuidPattern, type AuditAction } from '@testready/shared'
import { auditStatement, type AuditChange, type AuditCondition } from './audit'
import { badRequest, type RequestContext } from './http'
import { sessionDigest } from './identity'

/**
 * Request plumbing shared by every route: reading a route's parameters and body, answering for a missing record, and
 * the base of repositories that act for the signed-in account. Untrusted input is read once, here, at the route.
 */

/**
 * The account a repository acts for, the digest of the session it acts in, and the database: a request's signed-in
 * account (`RequestContext`), or named directly where there is no request, as the integration tests do to intercept the
 * database.
 */
export interface AccountScope {
  db: D1Database
  actor: string
  session: Promise<string>
}

/**
 * A repository that acts for the signed-in account. Its statements bind the account as ?1 and the digest of its session
 * as ?2 (`args()`), so every read and write rechecks in SQL that the session is still live and the account still holds
 * its grants. `session` is the same digest, for statements that bind it elsewhere, such as `auditStatement`.
 */
export abstract class AccountRepository {
  protected readonly actor: string
  protected readonly db: D1Database
  protected readonly session: Promise<string>

  constructor(scope: RequestContext | AccountScope) {
    const { db, actor, session } = 'req' in scope ? { db: scope.env.DB, actor: scope.get('actor').id, session: sessionDigest(scope) } : scope
    this.actor = actor
    this.session = session
    this.db = db
  }

  /** ?1 and ?2: the account and its session digest. */
  protected async args() { return [this.actor, await this.session] as const }

  /** The audit log entry for a change the account made, to run beside it in a batch (see `auditStatement`). */
  protected async audit<A extends AuditAction>(change: AuditChange<A>, when?: AuditCondition) {
    return auditStatement(this.db, { ...change, actor: this.actor, session: await this.session }, when)
  }
}

/** The answer for an item that does not exist or is out of the account's reach; the two are not told apart. */
export const notFound = (c: RequestContext) => c.json({ error: 'not_found' }, 404)

/** A route parameter that names a record by its id (a UUID); 400 otherwise. */
export const idParam = (c: RequestContext, name: string) => {
  const value = c.req.param(name)
  return value !== undefined && uuidPattern.test(value) ? value : badRequest()
}

/**
 * A route or query parameter written as a decimal integer of at least `min`, such as a revision, version or position;
 * 400 otherwise. `numberParam(c.req.query('revision'), 0)`.
 */
export function numberParam(value: string | undefined, min: number) {
  const number = value !== undefined && /^\d{1,15}$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(number) && number >= min ? number : badRequest()
}

/**
 * A keyset cursor `<time>:<id>`: the sort time and id of the last row of a page, for lists ordered by a time column and
 * then the id, newest first. `keysetCursor` reads a paged list's `cursor` query value (the `nextCursor` of the page before), null
 * when absent and 400 when malformed; `cursorOf` writes the cursor of a page's last row.
 */
export interface KeysetCursor { time: number; id: string }

export function keysetCursor(value: string | undefined): KeysetCursor | null {
  if (value === undefined) return null
  const match = /^(\d{1,16}):(.+)$/.exec(value)
  const time = match ? Number(match[1]) : NaN
  return match && Number.isSafeInteger(time) && uuidPattern.test(match[2]!) ? { time, id: match[2]! } : badRequest()
}

export const cursorOf = (time: number, id: string) => `${time}:${id}`

/** Zod fields for route bodies: a record id, and a revision the client read (`.nullable()` for one not created yet). */
export const idField = z.string().regex(uuidPattern)
export const revisionField = z.number().int().min(0)
/** A body string, trimmed, of at most `max` characters: required (`trimmedField`) or possibly empty (`optionalTrimmedField`). */
export const trimmedField = (max: number) => z.string().trim().min(1).max(max)
export const optionalTrimmedField = (max: number) => z.string().trim().max(max)
/** A supported interface locale, read as its entry: the code and the language's name. */
export const localeField = z.string().transform((code, context) => findLocale(code) ?? (context.addIssue({ code: 'custom', message: 'Unsupported locale' }), z.NEVER))
/** A list of distinct ids of at most `max` entries. */
export const idsField = (max: number) => z.array(idField).max(max).refine(ids => new Set(ids).size === ids.length)

/** `value` read by `schema`, or a 400 response: for a value that is not the whole body, such as a query or one field. */
export function parseValue<T extends z.ZodType>(schema: T, value: unknown, details = false): z.output<T> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  if (details) throw new RequestValidationError(result.error)
  return badRequest()
}

export const validationMessages = (error: z.ZodError) => error.issues.map(issue =>
  issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message)

export class RequestValidationError extends HTTPException {
  constructor(readonly issues: z.ZodError) { super(400) }
}

/**
 * The request's JSON body read by `schema` (use `z.strictObject` so unknown keys are rejected), or a 400 response when
 * the body is not JSON or does not match. Each route reads its body once, with one schema.
 */
export async function parsed<T extends z.ZodType>(c: RequestContext, schema: T, { details = false } = {}): Promise<z.output<T>> {
  if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== 'application/json') badRequest()
  return parseValue(schema, await c.req.json().catch(badRequest), details)
}
