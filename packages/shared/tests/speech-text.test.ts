import { test } from 'node:test'
import assert from 'node:assert/strict'
import { speechParts } from '../src/assistant/speech-text.ts'

const limit = 4000

test('text that fits one speech request is one part, trimmed', () => {
  assert.deepEqual(speechParts('  First read the units.  Then calculate. ', limit), ['First read the units.  Then calculate.'])
  assert.deepEqual(speechParts('   ', limit), [])
})

test('longer text splits between sentences into parts within the limit, each a stretch of the text', () => {
  const text = Array.from({ length: 200 }, (_, index) => `Sentence ${index + 1} explains one more detail of the method.`).join(' ')
  const parts = speechParts(text, limit)
  assert.ok(parts.length > 1)
  assert.ok(parts.every(part => part.length <= limit && part.endsWith('.')))
  assert.equal(parts.join(' '), text)
})

test('a sentence longer than a part splits between words, and a longer word at the limit', () => {
  const long = `${'word '.repeat(limit / 2).trim()}.`
  const parts = speechParts(long, limit)
  assert.ok(parts.length > 1)
  assert.ok(parts.every(part => part.length <= limit))
  assert.equal(parts.join(' '), long)
  assert.deepEqual(speechParts('x'.repeat(limit * 2 + 5), limit), ['x'.repeat(limit), 'x'.repeat(limit), 'x'.repeat(5)])
})

test('text without spaces between its sentences, as Chinese and Japanese are written, splits between sentences', () => {
  const text = '首先确认单位，然后进行计算，最后检查结果。'.repeat(Math.ceil(limit / 10))
  const parts = speechParts(text, limit)
  assert.ok(parts.length > 1)
  assert.ok(parts.every(part => part.length <= limit && part.endsWith('。')))
  assert.equal(parts.join(''), text)
})
