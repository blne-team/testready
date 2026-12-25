import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lessonDocument, lessonProblems, storyboard } from '../src/index.ts'

type Change = Record<string, unknown>
const box = (x: number, y = 0) => ({ x, y, width: 20, height: 20 })
const label = (id: string, x: number, more: Change = {}) => ({ id, region: 'fig', kind: 'label', text: `Label ${id}`, box: box(x), ...more })
const text = (id: string, words: string) => ({ id, region: 'notes', kind: 'text', text: words })
const add = (id: string, at?: unknown) => ({ op: 'add', id, ...at !== undefined && { at } })
const erase = (id: string) => ({ op: 'erase', id })
const parsed = (objects: Change[], steps: Change[], regions: Change[] = []) => lessonDocument.parse({
  version: 1, lang: 'en',
  pages: [{
    id: 'p1', objects, steps: steps.map((step, index) => ({ id: `s${index + 1}`, say: '', ops: [], ...step })),
    regions: [{ id: 'fig', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'notes', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }, ...regions],
  }],
})
/** What the checks find: each code with its step and objects. */
const found = (...lesson: Parameters<typeof parsed>) => lessonProblems(parsed(...lesson)).map(({ code, step, objects }) => [code, step, objects.join(' ')].filter(Boolean).join(' '))

test('objects of one figure that overlap while both are shown are named once, but not drawings, nor one that is gone', () => {
  const objects = [label('a', 0), label('b', 10), { id: 'line', region: 'fig', kind: 'arrow', points: [0, 0, 100, 100], box: box(0) }]
  assert.deepEqual(found(objects, [{ ops: [add('a'), add('line')] }, { ops: [add('b')] }]), ['objects_overlap s2 a b'])
  assert.deepEqual(found(objects, [{ ops: [add('a'), add('line')] }, { ops: [erase('a'), add('b')] }]), [])
  assert.deepEqual(found([label('a', 0)], [{ ops: [add('a')] }], [{ id: 'more', kind: 'flow', box: { x: 50, y: 50, width: 20, height: 20 } }]),
    ['regions_overlap fig more', 'regions_overlap notes more'])
})

test('an object no step adds is named, as nobody sees it', () => {
  assert.deepEqual(found([label('a', 0), label('b', 40)], [{ ops: [add('a')] }]), ['object_unused b'])
})

test('objects with words crowd a moment, and not a step that brings each as it is named', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const objects = ids.map((id, index) => label(id, 0, { box: { x: 0, y: index * 12, width: 20, height: 10 } }))
  const say = 'First alpha, then beta, gamma, delta, epsilon, zeta and eta.'
  assert.deepEqual(found(objects, [{ say, ops: ids.map(id => add(id)) }]), ['crowded_moment s1 a b c d e f g'])
  assert.deepEqual(found(objects, [{ say, ops: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta'].map((said, index) => add(ids[index]!, { said })) }]), [])
})

test('a long narration needs something to look at as it goes', () => {
  const say = 'The current is the same at every point of the loop because it has nowhere else to go. '.repeat(6)
  assert.deepEqual(found([label('a', 0)], [{ say, ops: [add('a')] }]), ['still_narration s1'])
  assert.deepEqual(found([label('a', 0), label('b', 40)], [{ say, ops: [add('a'), add('b', .5)] }]), [])
})

test('a passage that repeats the voice is named, in any language, and key words are not', () => {
  const say = 'Current is the same everywhere in a series circuit, because there is only one path for it.'
  assert.deepEqual(found([text('t', `**${say}**`)], [{ say, ops: [add('t')] }]), ['text_repeats_voice s1 t'])
  assert.deepEqual(found([text('t', 'One path, one current: $I_1 = I_2$')], [{ say, ops: [add('t')] }]), [])
  const said = '串联电路中只有一条通路，所以电流处处相等，电压则按电阻的大小分配给各个元件。'
  assert.deepEqual(found([text('t', said)], [{ say: said, ops: [add('t')] }]), ['text_repeats_voice s1 t'])
})

test('text erased before it can be read is named', () => {
  const passage = 'Kirchhoff: the voltages around any closed loop add up to zero, whichever way you go around it and wherever you begin.'
  assert.deepEqual(found([text('t', passage)], [{ say: 'Look at this law.', ops: [add('t')] }, { say: 'On we go.', ops: [erase('t')] }]), ['text_brief s2 t'])
  const say = 'Let us take the law slowly, one part at a time, and check it on the loop we drew together before.'
  assert.deepEqual(found([text('t', passage)], [{ say, ops: [add('t')] }, { say: 'On we go.', ops: [erase('t')] }]), [])
})

test('a question whose answer stands on the page is named, unless the page shows its other answers too', () => {
  const question = { id: 'q', region: 'notes', kind: 'question', item: { prompt: 'How much power?', interaction: { kind: 'choice', multiple: false, options: [
    { id: 'a', text: '$24\\,\\mathrm{W}$', correct: true }, { id: 'b', text: '$12\\,\\mathrm{W}$', correct: false }] } } }
  const asked = [{ ops: [add('t')] }, { ops: [add('q')], ask: 'q' }]
  assert.deepEqual(found([text('t', 'So $P = 24\\,\\mathrm{W}$'), question], asked), ['answer_shown s2 q t'])
  assert.deepEqual(found([text('t', 'Either 24 W or 12 W'), question], asked), [])
  assert.deepEqual(found([text('t', 'So $P = 24\\,\\mathrm{W}$'), question], [asked[0]!, { ops: [erase('t'), add('q')], ask: 'q' }]), [])
})

test('a question the learner has answered may go at once', () => {
  const question = { id: 'q', region: 'notes', kind: 'question', item: { prompt: 'What does the current do when the resistance is doubled and the voltage stays the same? Say why in your own words.', interaction: { kind: 'extendedText', reference: 'Any' } } }
  assert.deepEqual(found([question], [{ say: 'Try it.', ops: [add('q')], ask: 'q' }, { say: 'On we go.', ops: [erase('q')] }]), [])
})

test('a storyboard shows each step as it ends, and halfway through what it moves', () => {
  const lesson = parsed([label('a', 0)], [{ ops: [add('a')] }, { cues: [{ object: 'a', track: 'x', from: 0, to: 50, at: 0.5, until: 0.9 }, { object: 'a', track: 'opacity', from: 1, to: 0.5, at: 0, until: 0.1 }] }])
  const frames = storyboard(lesson)
  assert.deepEqual(frames.map(({ applied, step, moment }) => `${applied} ${step} ${moment}`), ['1 s1 end', '2 s2 middle', '2 s2 end'])
  assert.deepEqual(frames.map(({ position }) => position), [1, .7, 1])
})
