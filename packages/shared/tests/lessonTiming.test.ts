import assert from 'node:assert/strict'
import { test } from 'node:test'
import { learnerLesson, lessonDocument, lessonScene, stepPhrases, type LessonNarration } from '../src/index.ts'

const say = 'Close the switch, and current flows through the lamp.'
type Change = Record<string, unknown>
/** A page with a circuit in a figure and a note in a flow region, whose second step is `step`; its first shows `shown`. */
const lesson = (step: Change, shown: string[] = ['circuit']) => ({
  version: 1, lang: 'en',
  pages: [{
    id: 'p1',
    regions: [{ id: 'fig', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'notes', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }],
    objects: [
      ...['circuit', 'current', 'glow'].map((id, x) => ({ id, region: 'fig', kind: 'rectangle', box: { x: x * 30, y: 0, width: 20, height: 20 } })),
      { id: 'note', region: 'notes', kind: 'text', text: 'A note' },
      { id: 'power', region: 'notes', kind: 'control', input: 'slider', text: 'Power', initial: 0, bindings: [{ object: 'glow', track: 'opacity', from: 0, to: 1 }] },
    ],
    steps: [{ id: 's1', say: 'Look.', ops: shown.map(id => ({ op: 'add', id })) }, { id: 's2', say, ops: [], ...step }],
  }],
})
/** What the lesson whose second step is `step` is refused for: each reason with where in the step it is. */
const problems = (step: Change, shown?: string[]) => (lessonDocument.safeParse(lesson(step, shown)).error?.issues ?? [])
  .map(issue => `${(issue as { params?: { reason?: string } }).params?.reason ?? issue.code} ${issue.path.slice(4).join('.')}`)
const add = (id: string, at?: unknown) => ({ op: 'add', id, ...at !== undefined && { at } })
const said = (words: string, more: Change = {}) => ({ said: words, ...more })
const turn = (at: unknown, until?: unknown, more: Change = {}) => ({ object: 'circuit', track: 'rotate', from: 0, to: 90, at, ...until !== undefined && { until }, ...more })

test('a step is timed by the phrases of its narration', () => {
  assert.deepEqual(problems({
    ops: [add('note'), add('current', said('current flows')), { op: 'emphasize', id: 'circuit', mark: 'circle', at: said('the lamp') }],
    cues: [turn(said('Close the switch'))],
  }), [])
  // Its start and end go with either way of timing it.
  assert.deepEqual(problems({ ops: [add('current', said('current flows'))], cues: [turn(0, 1)] }), [])
  assert.deepEqual(problems({ ops: [add('current', .4)], cues: [turn(.5, .9)] }), [])
})

test('a phrase the narration does not say is refused with the nearest it does', () => {
  const issue = lessonDocument.safeParse(lesson({ ops: [add('current', said('Current flows'))] })).error!.issues[0]!
  assert.deepEqual(issue.path, ['pages', 0, 'steps', 1, 'ops', 0, 'at'])
  assert.equal(issue.message, 'The narration does not say "Current flows"; it says "current flows"')
  assert.deepEqual(problems({ ops: [add('current', said('voltage'))] }), ['phrase_missing ops.0.at'])
  assert.deepEqual(problems({ ops: [add('current', said('the'))] }), ['phrase_repeated ops.0.at'])
  assert.deepEqual(problems({ ops: [add('current', said('the', { nth: 2 }))] }), [])
  // A silent step has no phrases; shares of it order what it does.
  assert.deepEqual(problems({ say: '', cues: [turn(0, .5), turn(.5, 1, { from: 90, to: 0 })] }), [])
  assert.deepEqual(problems({ say: '', cues: [turn(0, .5), turn(.4, 1)] }), ['motion_interval cues.1'])
  assert.deepEqual(problems({ say: '', ops: [add('current', said('current'))] }), ['phrase_missing ops.0.at'])
})

test('only narration timed by its phrases must be written as it is spoken', () => {
  const formula = 'So E = mc² holds.'
  assert.deepEqual(problems({ say: formula, ops: [add('current', said('holds'))] }), ['say_not_spoken say'])
  assert.deepEqual(problems({ say: 'So E equals m c squared holds.', caption: formula, ops: [add('current', said('holds'))] }), [])
  assert.deepEqual(problems({ say: formula, ops: [add('current', .5)] }), [])
})

test('operations and movements keep an order the text alone decides', () => {
  assert.deepEqual(problems({ ops: [add('current', said('the lamp')), add('note', said('current flows'))] }), ['moment_order ops.1.at'])
  assert.deepEqual(problems({ ops: [add('current', said('current flows')), add('note')] }), ['moment_order ops.1.at'])
  assert.deepEqual(problems({ ops: [add('current', said('current flows'))], cues: [turn(.2, .4)] }), ['moment_mixed cues.0.at'])
  assert.deepEqual(problems({ cues: [turn(said('the lamp'), said('current flows'))] }), ['motion_interval cues.0'])
  assert.deepEqual(problems({ cues: [turn(said('current flows')), turn(said('flows'))] }), ['motion_interval cues.1'])
  // Only the start of a phrase says when a movement ends.
  assert.deepEqual(problems({ cues: [turn(said('the lamp', { edge: 'end' }))] }), ['motion_interval cues.0'])
  assert.deepEqual(problems({ cues: [turn(.2)] }), ['motion_interval cues.0'])
})

test('nothing moves, or is controlled, before it is on the board', () => {
  const moved = (at: unknown) => ({ ...turn(at), object: 'current' })
  assert.deepEqual(problems({ ops: [add('current', said('current flows'))], cues: [moved(said('Close the switch'))] }), ['moment_order cues.0.at'])
  assert.deepEqual(problems({ ops: [add('current', said('current flows'))], cues: [moved(said('the lamp'))] }), [])
  assert.deepEqual(problems({ ops: [add('power'), add('glow', said('the lamp'))] }), ['moment_order ops'])
  assert.deepEqual(problems({ ops: [add('glow', said('the lamp')), add('power', said('the lamp'))] }), [])
})

test('a timed erase leaves its gap, and is for good', () => {
  const erase = (id: string, at?: unknown) => ({ op: 'erase', id, ...at !== undefined && { at } })
  assert.deepEqual(problems({ ops: [erase('circuit', said('the lamp'))] }), [])
  assert.deepEqual(problems({ ops: [erase('note', said('the lamp'))] }, ['circuit', 'note']), ['erase_in_flow ops.0.at'])
  assert.deepEqual(problems({ ops: [erase('note')] }, ['circuit', 'note']), [])
  assert.deepEqual(problems({ ops: [erase('circuit', said('current flows')), add('circuit', said('the lamp'))] }), ['object_readded ops.1'])
  assert.deepEqual(problems({ ops: [erase('circuit'), add('circuit')] }), [])
})

test('a movement stays in the clip that says its start', () => {
  const long = `First ${'word '.repeat(178)}stop. Then finish.`
  assert.deepEqual(problems({ say: long, cues: [turn(said('First'), said('finish'))] }), ['cue_across_clips cues.0'])
  assert.deepEqual(problems({ say: long, cues: [turn(said('Then'), said('finish'))] }), [])
})

test('a timed step shows each object at its moment and ends as its finished board', () => {
  const doc = lessonDocument.parse(lesson({
    ops: [add('note'), add('current', said('current flows')), { op: 'emphasize', id: 'circuit', mark: 'circle', at: said('the lamp') }, { op: 'erase', id: 'circuit', at: said('the lamp', { edge: 'end' }) }],
    cues: [{ ...turn(said('current flows')), object: 'current', ease: 'steady' }],
  }))
  const narration: LessonNarration = { s2: { clips: ['c'], phrases: [{ said: 'current flows', nth: 1, start: .4, end: .6 }, { said: 'the lamp', nth: 1, start: .8, end: .9 }] } }
  const scene = lessonScene(learnerLesson(doc), narration)
  const at = (position: number) => {
    const frame = scene.at(2, () => position)
    const { waiting, staying, marks } = frame.stage(frame.happened())
    return { waiting: [...waiting], staying, marked: Object.keys(marks), turned: frame.presentation('current')!().rotate }
  }
  assert.deepEqual(at(0), { waiting: ['current'], staying: ['circuit'], marked: [], turned: 0 })
  assert.deepEqual(at(.4), { waiting: [], staying: ['circuit'], marked: [], turned: 0 })
  assert.deepEqual(at(.8), { waiting: [], staying: ['circuit'], marked: ['circuit'], turned: 90 })
  assert.deepEqual(at(1), { waiting: [], staying: [], marked: [], turned: 90 })
  // The board a step leaves, which progress and the tutor go by, is the finished one at any moment.
  assert.deepEqual(scene.at(2, () => 0).board.visible, ['note', 'current'])
  // Without known times the phrases are estimated, in the same order.
  const estimated = lessonScene(learnerLesson(doc)).at(2, () => .5)
  assert.equal(estimated.unfinished(), true)
  assert.equal(scene.at(2, () => .89).unfinished(), true)
  assert.equal(scene.at(2, () => .9).unfinished(), false)
  assert.equal(estimated.happened(), 2)
  assert.deepEqual(stepPhrases(doc.pages[0]!.steps[1]!).map(phrase => phrase.said), ['current flows', 'the lamp', 'the lamp', 'current flows'])
})

test('what a step points at waits for its words as they are timed, like all that names a phrase', () => {
  const doc = lessonDocument.parse(lesson({ focus: [{ objects: ['circuit'], at: said('the lamp') }] }))
  const step = doc.pages[0]!.steps[1]!
  assert.ok(stepPhrases(step).some(phrase => phrase.said === 'the lamp'))
  assert.equal(stepPhrases({ ops: [], focus: [{ objects: ['circuit'], at: .5 }] }).length, 0)
})

test('a movement starts and stops gently unless its speed says something', () => {
  const turned = (more: Change) => lessonScene(learnerLesson(lessonDocument.parse(lesson({ cues: [turn(0, 1, more)] })))).at(2, () => .25).presentation('circuit')!()
  assert.ok(turned({}).rotate! < 90 * .25)
  assert.equal(turned({ ease: 'steady' }).rotate, 90 * .25)
  assert.equal(turned({ track: 'opacity', from: 0, to: 1 }).opacity, .25)
  assert.ok(turned({ track: 'opacity', from: 0, to: 1, ease: 'gentle' }).opacity! < .25)
})
