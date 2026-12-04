import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validate, version } from 'uuid'
import { newId } from '../src/ids.ts'

test('new ids are valid RFC 9562 version 7 UUIDs', () => {
  const id = newId()
  assert.ok(validate(id))
  assert.equal(version(id), 7)
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('ids created later sort after earlier ones', () => {
  const ids = Array.from({ length: 200 }, () => newId())
  assert.deepEqual([...ids].sort(), ids)
  assert.equal(new Set(ids).size, ids.length)
})
