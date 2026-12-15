import { v7 } from 'uuid'

/**
 * A new record or request id: a time-ordered UUIDv7 (RFC 9562), so ids created later sort after earlier ones and lists
 * in creation order page by id alone.
 */
export function newId() {
  return v7()
}

/** A valid id: a lowercase RFC 9562 UUID of any version. New ids are UUIDv7 (`newId`), but ids are opaque to validation. */
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** An id an author writes, such as a lesson object's or a choice option's: a letter, then letters, digits, `_` or `-`. */
export const authoredIdPattern = /^[A-Za-z][A-Za-z0-9_-]*$/
