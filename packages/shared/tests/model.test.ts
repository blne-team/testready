import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelLimits } from '../src/board/board-model.ts'
import { lessonDocument, learnerLesson, lessonPageText } from '../src/lesson/lesson.ts'
import { lessonScene } from '../src/lesson/lesson-scene.ts'

const block = { shape: 'box', size: [1, 1, 1], at: [0, 0, 0], color: 'steel' }
const parts = [
  { id: 'base', text: 'Base', shapes: [block] },
  { id: 'arm', text: 'Arm', turns: { axis: 'z' }, shapes: [{ shape: 'rod', radius: 0.1, from: [0, 0, 0], to: [0, 2, 0], color: 'red' }] },
  { id: 'drawer', text: 'Drawer', slides: [0, 0, 2], shapes: [block] },
]
const views = [{ id: 'front', text: 'Front', yaw: 0, tilt: 10 }, { id: 'side', text: 'Side', yaw: 90, tilt: 30 }]
/** A page of one model, with `more` of its fields and `step` of its first step's. */
const lesson = (more: object = {}, step: object = {}) => ({
  version: 1, lang: 'en', pages: [{
    id: 'p', regions: [{ id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 100, height: 100 } }],
    objects: [{ id: 'machine', region: 'figure', box: { x: 0, y: 0, width: 100, height: 100 }, kind: 'model', alt: 'A machine', parts, views, ...more }],
    steps: [{ id: 's1', say: 'Look.', ops: [{ op: 'add', id: 'machine' }], ...step }, { id: 's2', say: 'And on.', ops: [] }],
  }],
})
const refusals = (document: object) => lessonDocument.safeParse(document).error?.issues.map(issue => (issue as { params?: { reason?: string } }).params?.reason ?? issue.code) ?? []
const cue = (fields: object) => lesson({}, { cues: [{ object: 'machine', at: 0, until: 1, ...fields }] })
const at = (document: object, applied: number, time: number, inputs?: Map<string, { yaw: number; tilt: number }>) => lessonScene(learnerLesson(lessonDocument.parse(document))).at(applied, () => time, inputs)

test('a part of a model moves only as it says: it fades, and turns and slides when it can', () => {
  assert.deepEqual(refusals(cue({ part: 'arm', track: 'rotate', from: 0, to: 90 })), [])
  assert.deepEqual(refusals(cue({ part: 'drawer', track: 'value', from: 0, to: 1 })), [])
  assert.deepEqual(refusals(cue({ part: 'base', track: 'opacity', from: 1, to: 0 })), [])
  for (const refused of [{ part: 'base', track: 'rotate', from: 0, to: 90 }, { part: 'arm', track: 'value', from: 0, to: 1 }, { part: 'arm', track: 'x', from: 0, to: 10 }, { part: 'wheel', track: 'opacity', from: 0, to: 1 }]) {
    assert.deepEqual(refusals(cue(refused)), ['motion_target'], JSON.stringify(refused))
  }
  assert.equal(at(cue({ part: 'arm', track: 'rotate', from: 0, to: 90, ease: 'steady' }), 1, 0.5).presentation('machine', 'arm')!().rotate, 45)
})

test('a lesson looks at a model from its views, goes from one to the next, and stays there', () => {
  const going = lesson({}, { cues: [{ object: 'machine', track: 'view', at: 0.5, until: 1, to: 'side', ease: 'steady' }] })
  assert.deepEqual(at(going, 1, 0.2).viewpoint('machine'), { yaw: 0, tilt: 10 })
  assert.deepEqual(at(going, 1, 0.75).viewpoint('machine'), { yaw: 45, tilt: 20 })
  assert.deepEqual(at(going, 2, 0).viewpoint('machine'), { yaw: 90, tilt: 30 })
  assert.equal(at(going, 0, 0).viewpoint('machine'), undefined)
  assert.deepEqual(refusals(cue({ track: 'view', to: 'back' })), ['part_missing'])
  // Where the learner turned it to counts first, and only a model is turned.
  const turned = new Map([['machine', { yaw: 12, tilt: 3 }]])
  assert.deepEqual(at(going, 1, 1, turned).viewpoint('machine'), { yaw: 12, tilt: 3 })
  assert.equal(at(going, 1, 1).accepts('machine', { yaw: 1, tilt: 1 }), true)
  assert.equal(at(going, 1, 1).accepts('machine', 0.5), false)
})

test('a part is pointed at for one step, and the lesson says how far it turns a part', () => {
  const pointing = lesson({}, { ops: [{ op: 'add', id: 'machine' }, { op: 'emphasize', id: 'machine', mark: 'highlight', part: 'arm' }], cues: [{ object: 'machine', part: 'arm', track: 'rotate', at: 0, until: 1, from: 20, to: -90 }] })
  assert.deepEqual(at(pointing, 1, 1).stage(0).marks.machine, [{ mark: 'highlight', part: 'arm' }])
  assert.deepEqual(at(pointing, 2, 1).stage(0).marks.machine, [])
  assert.deepEqual(at(pointing, 1, 0).turns('machine', 'arm'), [-90, 20])
  assert.deepEqual(at(pointing, 1, 0).turns('machine', 'base'), [0, 0])
})

test('what first fades in from nothing is hidden from the step that adds it, and anew once it is erased', () => {
  const page = lesson().pages[0]!
  const fade = (from: number, to: number) => ({ object: 'machine', part: 'arm', track: 'opacity', at: 0, until: 1, from, to })
  const shown = (steps: object[]) => {
    const document = { ...lesson(), pages: [{ ...page, steps: steps.map((step, index) => ({ id: `s${index}`, say: 'Look.', ops: [], ...step })) }] }
    return steps.map((_, index) => at(document, index + 1, 1).presentation('machine', 'arm')?.().opacity)
  }
  const add = { ops: [{ op: 'add', id: 'machine' }] }
  assert.deepEqual(shown([add, {}, { cues: [fade(0, 1)] }, {}]), [0, 0, 1, 1])
  assert.deepEqual(shown([add, { cues: [fade(1, 0)] }, { cues: [fade(0, 1)] }]), [undefined, 0, 1])
  assert.deepEqual(shown([add, { ops: [{ op: 'erase', id: 'machine' }] }, add, { cues: [fade(0, 1)] }]), [undefined, undefined, 0, 1])
})

test('a model is refused with too many shapes, a rod without a length or two parts of one name', () => {
  const many = Array.from({ length: modelLimits.shapes + 1 }, () => block)
  assert.deepEqual(refusals(lesson({ parts: [{ id: 'all', text: 'All', shapes: many }] })), ['model_shapes'])
  assert.deepEqual(refusals(lesson({ parts: [{ id: 'bar', text: 'Bar', shapes: [{ shape: 'rod', radius: 1, from: [1, 1, 1], to: [1, 1, 1], color: 'red' }] }] })), ['model_rod'])
  assert.deepEqual(refusals(lesson({ parts: [parts[0], parts[0]] })), ['id_taken'])
})

test('the tutor and screen readers read what a model is and what its parts are called', () => {
  assert.match(lessonPageText(lessonDocument.parse(lesson()).pages[0]!, 1), /A machine\nBase\nArm\nDrawer/)
})
