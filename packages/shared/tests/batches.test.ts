import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packBatches } from '../src/base/batches.ts'

test('entries pack in order into batches within the size and the count, an oversized entry alone', () => {
  const entries = ['aaaa', 'bb', 'cccccccccccccccccccc', 'd', 'e', 'f']
  // Each entry measures its JSON (its length and two quotes) and a comma.
  const batches = packBatches(entries, { envelopeBytes: 2, maxBytes: 12, maxEntries: 2 })
  assert.deepEqual(batches, [['aaaa'], ['bb'], ['cccccccccccccccccccc'], ['d', 'e'], ['f']])
  assert.deepEqual(packBatches([], { envelopeBytes: 0, maxBytes: 10 }), [])
})

test('a batch can be measured by another size than JSON', () => {
  const batches = packBatches(['ab', 'cd', 'ef'], { envelopeBytes: 0, maxBytes: 4, entryBytes: text => text.length })
  assert.deepEqual(batches, [['ab', 'cd'], ['ef']])
})

test('what entries carry counts toward their batch and every later one, and each budget bounds a batch', () => {
  // Each entry carries its own length into every later envelope, as a lesson save's order lists the pages saved so far.
  const carried = packBatches(['aa', 'bb', 'cc', 'dd'], { envelopeBytes: 0, maxBytes: 10, entryBytes: text => text.length, carriedBytes: text => text.length })
  assert.deepEqual(carried, [['aa', 'bb'], ['cc'], ['dd']])
  const budgeted = packBatches([3, 1, 2, 2], { envelopeBytes: 0, maxBytes: 100, entryBytes: () => 1, budgets: [{ of: value => value, max: 4 }] })
  assert.deepEqual(budgeted, [[3, 1], [2, 2]])
})
