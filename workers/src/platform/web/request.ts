import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { pageLimits, uuidPattern, type HostedErrorCode } from '@testready/shared'
import { badRequest, errorBody, fail, LimitRefusal, type RequestContext } from './http'
import { fromBase64, toBase64 } from '../crypto/digest'

/**
 * Request plumbing shared by every route: reading a route's parameters and body, and answering for a missing
 * record. Untrusted input is read once, here, at the route.
 */

/** The answer for an item that does not exist or is out of the account's reach; the two are not told apart. */
export const notFound = (c: RequestContext) => fail(c, 'not_found', 404)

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

/**
 * A cursor for a list paged in an order of its own, such as by titles and then the id: the sort values of a page's last
 * row, as base64url JSON. `sortCursor` reads a list's `cursor` query value with its `size` values (null when absent, 400
 * when malformed), `sortCursorOf` writes the cursor of a page's last row, and `afterCursor` is the SQL that keeps the rows
 * after it in the list's order (`columns`, each with its collation).
 */
export type SortCursor = (string | number)[]

export function sortCursor(value: string | undefined, size?: number): SortCursor | null {
  if (value === undefined) return null
  if (value.length > pageLimits.cursorChars) badRequest()
  let values: unknown
  try {
    values = JSON.parse(new TextDecoder().decode(fromBase64(value, 'base64url')))
  } catch {
    badRequest()
  }
  const schema = z.array(z.union([z.string(), z.number()]))
  return parseValue(size === undefined ? schema : schema.length(size), values)
}

export const sortCursorOf = (...values: SortCursor) => toBase64(Uint8Array.from(new TextEncoder().encode(JSON.stringify(values))), 'base64url')

/** SQL and its arguments: the row of sort `columns` comes after `cursor` (`sortCursor`), or any row without one. */
export const afterCursor = (columns: string[], cursor: SortCursor | null) => cursor
  ? { sql: `(${columns.join(', ')}) > (${columns.map(() => '?').join(', ')})`, args: cursor }
  : { sql: '1', args: [] }

/** The `cursor` query value of a list paged by id alone (the id of the last row before): null when absent, 400 when not an id. */
export const idCursor = (value: string | undefined) => value === undefined ? null : uuidPattern.test(value) ? value : badRequest()
/** The `cursor` query value of a page that continues after a position (a list in position order), or null for the first page. */
export const positionCursor = (value: string | undefined) => value === undefined ? null : numberParam(value, 0)

/** Zod fields for route bodies: a record id, and a revision the client read (`.nullable()` for one not created yet). */
export const idField = z.string().regex(uuidPattern)
export const revisionField = z.number().int().min(0)
/** A body string, trimmed, of at most `max` characters: required (`trimmedField`) or possibly empty (`optionalTrimmedField`). */
export const trimmedField = (max: number) => z.string().trim().min(1).max(max)
export const optionalTrimmedField = (max: number) => z.string().trim().max(max)
/** A list of distinct ids of at most `max` entries. */
export const idsField = (max: number) => z.array(idField).max(max).refine(ids => new Set(ids).size === ids.length)

/** `value` read by `schema`, or a 400 response: for a value that is not the whole body, such as a query or one field. */
export function parseValue<T extends z.ZodType>(schema: T, value: unknown, details = false): z.output<T> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  // A value past a named limit (`refusedAs`) is refused with that limit's code.
  const limit = result.error.issues.find(issue => issue.code === 'custom' && issue.params?.limit)
  if (limit?.code === 'custom') throw new LimitRefusal(limit.params!.limit as HostedErrorCode)
  if (details) throw new RequestValidationError(result.error)
  return badRequest()
}

export const validationMessages = (error: z.ZodError) => error.issues.map(issue =>
  issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message)

class RequestValidationError extends HTTPException {
  constructor(readonly issues: z.ZodError) { super(400) }
}

/** Answers an error a route threw. */
export function answerError(error: unknown, c: RequestContext) {
  if (error instanceof RequestValidationError) return fail(c, 'invalid_request', 400, { issues: validationMessages(error.issues) })
  const { status, error: code } = errorBody(c, error)
  return fail(c, code, status)
}

/**
 * The request's JSON body read by `schema` (use `z.strictObject` so unknown keys are rejected), or a 400 response when
 * the body is not JSON or does not match. Each route reads its body once, with one schema.
 */
export async function parsed<T extends z.ZodType>(c: RequestContext, schema: T, { details = false } = {}): Promise<z.output<T>> {
  if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== 'application/json') badRequest()
  return parseValue(schema, await c.req.json().catch(badRequest), details)
}
