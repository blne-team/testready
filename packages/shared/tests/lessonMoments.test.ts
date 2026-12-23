import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clipTimes, decodeClipTimes, encodeClipTimes, inOneClip, momentPosition, narrationClipLimits, phrasePlace, timedPhrases, unspokenText,
} from '../src/index.ts'

const english = 'Close the switch, and current flows through the lamp. The lamps glow.'
const chinese = '合上开关，电流就流过灯泡。再断开开关，灯泡就熄灭了。'

test('a phrase is found where the narration says it, in whole words', () => {
  assert.deepEqual(phrasePlace(english, { said: 'current flows' }), { from: 22, to: 35 })
  // "lamps" does not say "lamp".
  assert.deepEqual(phrasePlace(english, { said: 'lamp' }), { from: 48, to: 52 })
  assert.deepEqual(phrasePlace(english, { said: 'witch' }), { problem: 'phrase_missing', closest: '' })
  assert.deepEqual(phrasePlace(english, { said: 'close the switch' }), { problem: 'phrase_missing', closest: 'Close the switch' })
  assert.deepEqual(phrasePlace(english, { said: 'the bright switch' }), { problem: 'phrase_missing', closest: 'switch' })
  // Scripts without spaces have no word edges to keep to.
  assert.deepEqual(phrasePlace(chinese, { said: '流就' }), { from: 6, to: 8 })
  assert.deepEqual(phrasePlace('スイッチを入れると、電流が流れます。', { said: '電流' }), { from: 10, to: 12 })
  assert.equal('problem' in phrasePlace('أغلق المفتاح، فيمر التيار.', { said: 'التيار' }), false)
  // One letter may be written composed or decomposed.
  assert.equal('problem' in phrasePlace('Le the\u0301 est pret.', { said: 'th\u00e9' }), false)
})

test('a phrase said more than once says which', () => {
  assert.deepEqual(phrasePlace(chinese, { said: '灯泡' }), { problem: 'phrase_repeated', times: 2 })
  assert.deepEqual(phrasePlace(chinese, { said: '灯泡', nth: 2 }), { from: 19, to: 21 })
  assert.deepEqual(phrasePlace(chinese, { said: '灯泡', nth: 3 }), { problem: 'phrase_missing', closest: '灯泡' })
})

test('narration written as it is spoken has no shorthand', () => {
  for (const say of ['E = mc²', 'up 12.5%', '$40', '75°C', '90 km/h', 'at 10:30', '1250 dollars', 'in 1905', '5 kΩ', 'x₁']) assert.ok(unspokenText(say), say)
  for (const say of ['a base of 12 centimetres, a height of 5', "Dr. Lee's well-known rule (the first).", '底是12厘米，高是5厘米。', 'nineteen oh five']) {
    assert.equal(unspokenText(say), undefined, say)
  }
})

test('a moment without a known time is estimated from its place in its clip', () => {
  assert.equal(momentPosition(english, .4), .4)
  assert.equal(momentPosition('abcdefghij', { said: 'abcdefghij', edge: 'end' }), 1)
  const [start, end] = [momentPosition(english, { said: 'current flows' }), momentPosition(english, { said: 'current flows', edge: 'end' })]
  assert.ok(0 < start && start < end && end < momentPosition(english, { said: 'glow' }))
  // A known time comes before the estimate, for the time of the phrase it was measured for.
  const timed = [{ said: '灯泡', nth: 2, start: .7, end: .8 }]
  assert.equal(momentPosition(chinese, { said: '灯泡', nth: 2, edge: 'end' }, timed), .8)
  assert.notEqual(momentPosition(chinese, { said: '灯泡', nth: 1 }, timed), .7)
})

/** The word times Fish Audio gave for these sentences (design/lesson-timing.md). */
const words = (text: string) => text.split(' ').map(entry => {
  const [word, start, end] = entry.split('|') as [string, string, string]
  return { text: word, start: Number(start), end: Number(end) }
})
const lamp = 'Close the switch, and current flows through the lamp.'
const lampTimes = clipTimes(lamp, 2.8, words('Close|0|.32 the|.32|.32 switch|.32|.8 and|1.12|1.28 current|1.28|1.6 flows|1.6|1.92 through|1.92|2.08 the|2.08|2.16 lamp|2.16|2.48'))!

test('word times place a step’s phrases, and survive being stored', () => {
  assert.deepEqual(decodeClipTimes(encodeClipTimes(lampTimes)), lampTimes)
  const near = (value: number, seconds: number) => assert.ok(Math.abs(value - seconds / 2.8) < 1e-9)
  const [close, current, lit] = timedPhrases(lamp, [{ said: 'Close the switch' }, { said: 'current flows', edge: 'end' }, { said: 'the lamp' }], [lampTimes])
  near(close!.start, 0)
  near(close!.end, .8)
  near(current!.start, 1.28)
  near(current!.end, 1.92)
  near(lit!.start, 2.08)
  // A clip without times leaves its phrases to the player's estimate.
  assert.deepEqual(timedPhrases(lamp, [{ said: 'the lamp' }], [null]), [])
})

test('word times that cannot be right are not used', () => {
  assert.equal(clipTimes('mass and energy are the same', 5, words('mass|.1|.4 and|.4|.4 energy|2.5|2.5')), null)
  assert.equal(clipTimes('one two three', 2, words('one|.5|.5 two|.5|.5 three|.5|.9')), null)
  assert.equal(clipTimes('one two', 2, words('one|0|.5 three|.5|.9')), null)
  // A pause at a comma is no gap between words.
  assert.ok(clipTimes('one, two', 2, words('one|0|.4 two|1.2|1.6')))
})

test('narration of several clips gives each an equal part of the step', () => {
  const sentence = `${'word '.repeat(narrationClipLimits.chars / 5 - 1)}stop.`
  const say = `${sentence} Then finish here.`
  assert.ok(momentPosition(say, { said: 'finish' }) > .5)
  assert.ok(momentPosition(say, { said: 'stop', edge: 'end' }) <= .5)
  assert.equal(inOneClip(say, { from: 0, to: sentence.length }), true)
  assert.equal(inOneClip(say, { from: 0, to: say.length }), false)
  const [finish] = timedPhrases(say, [{ said: 'finish here' }], [null, clipTimes('Then finish here.', 2, words('Then|0|.4 finish|.5|1 here|1|1.4'))])
  assert.deepEqual([finish!.start, finish!.end], [.5 + .25 / 2, .5 + .7 / 2])
})

test('the longest clip’s times fit a stored file’s metadata', () => {
  const text = '字'.repeat(narrationClipLimits.chars)
  const times = clipTimes(text, 200, Array.from(text, (word, index) => ({ text: word, start: index * .22, end: index * .22 + .2 })))!
  assert.ok(encodeClipTimes(times).length < 8192 - 200)
})
