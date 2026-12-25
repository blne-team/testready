import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newId, uuidPattern } from '../src/base/ids.ts'

test('a valid id is a lowercase RFC 9562 UUID of any version and nothing else', () => {
  for (const id of [newId(), '6ba7b810-9dad-11d1-80b4-00c04fd430c8', '0b5ab5b0-6a5c-4b7a-9a0e-2ef5d0e9b0c1']) assert.match(id, uuidPattern)
  for (const id of [newId().toUpperCase(), newId().slice(1), '01a23f7f-1d4d-760e-cd11-61c86396eec4', `${newId()}0`]) assert.doesNotMatch(id, uuidPattern)
})

test('new ids are UUIDv7s', () => {
  assert.equal(newId()[14], '7')
})
