import { v7 } from 'uuid'

/**
 * A new record or request id: a time-ordered UUIDv7 (RFC 9562), so ids created later sort after earlier ones and lists
 * in creation order page by id alone.
 */
export function newId() {
  return v7()
}
