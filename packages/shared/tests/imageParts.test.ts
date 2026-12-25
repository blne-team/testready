import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardObject } from '../src/board/board-object-schema.ts'
import { boardObjectText } from '../src/board/board-object.ts'
import { learnerLesson, lessonDocument } from '../src/lesson/lesson.ts'
import { lessonScene } from '../src/lesson/lesson-scene.ts'

const media = '0193f6b2-6c1e-7a00-8000-000000000001'
const svg = `<svg viewBox="0 0 100 50"><g id="needle"><path d="M50 50 L10 10" stroke="black"/></g></svg>`

/** A photographed device with two named parts, a scenario that shows one, and a step that marks the other. */
function photoLesson() {
  return {
    version: 1, lang: 'en',
    pages: [{ id: 'bench', regions: [
      { id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } },
      { id: 'panel', kind: 'flow', box: { x: 60, y: 0, width: 40, height: 100 } },
    ], objects: [
      { id: 'photo', kind: 'image', region: 'figure', box: { x: 0, y: 0, width: 100, height: 100 }, media, alt: 'A contactor seen from the front',
        parts: [
          { id: 'aux', text: 'Auxiliary contact', shape: 'rectangle', box: { x: 62, y: 20, width: 18, height: 30 } },
          { id: 'coil', text: 'Coil terminals', shape: 'ellipse', box: { x: 10, y: 70, width: 20, height: 12 } },
        ] },
      { id: 'meter', kind: 'illustration', region: 'figure', box: { x: 0, y: 0, width: 30, height: 30 }, alt: 'A meter', svg },
      { id: 'starter', kind: 'scenario', region: 'panel', text: 'Starter', states: [
        { id: 'idle', text: 'Coil off.', actions: [{ text: 'Press START', to: 'on' }] },
        { id: 'on', text: 'Coil on.', actions: [{ text: 'Press STOP', to: 'idle' }] },
      ], bindings: [{ object: 'photo', part: 'aux', track: 'opacity', from: 0, to: 1, when: ['on'] }] },
    ], steps: [
      { id: 'look', say: 'Find the coil terminals.', ops: [{ op: 'add', id: 'photo' }, { op: 'emphasize', id: 'photo', mark: 'circle', part: 'coil' }] },
      { id: 'try', say: 'Press START.', ops: [{ op: 'add', id: 'starter' }, { op: 'add', id: 'meter' }],
        cues: [{ object: 'photo', part: 'coil', track: 'scale', from: 1, to: 1.2, at: 0, until: 1 }] },
    ] }],
  }
}

const issues = (value: unknown) => {
  const parsed = lessonDocument.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map(issue => [issue.path.join('.'), (issue as { params?: { reason?: string } }).params?.reason])
}

test('an image names parts that steps mark and cues and controls present, in the image’s own coordinates', () => {
  const lesson = learnerLesson(lessonDocument.parse(photoLesson()))
  assert.deepEqual(lessonScene(lesson).at(1, () => 0).board.marks.photo, [{ mark: 'circle', part: 'coil' }])
  const scene = lessonScene(lesson)
  const step = scene.at(2, () => 0.5)
  assert.equal(step.presentation('photo', 'coil')!().scale, 1.1)
  assert.equal(step.presentation('photo', 'aux')!().opacity, 0)
  const pressed = scene.at(2, () => 1, new Map([['starter', 'on']]))
  assert.equal(pressed.presentation('photo', 'aux')!().opacity, 1)
  assert.equal(boardObjectText(lesson.pages[0]!.objects[0]!), 'A contactor seen from the front\nAuxiliary contact\nCoil terminals')
})

test('a part is named once, marked only where marks show, and moved only as its role allows', () => {
  const repeated = photoLesson()
  repeated.pages[0]!.objects[0]!.parts!.push({ id: 'aux', text: 'Main contact', shape: 'rectangle', box: { x: 40, y: 20, width: 18, height: 30 } })
  assert.deepEqual(issues(repeated), [['pages.0.objects.0.parts.2.id', 'id_taken']])

  const unknown = photoLesson()
  unknown.pages[0]!.steps[0]!.ops[1] = { op: 'emphasize', id: 'photo', mark: 'circle', part: 'fuse' }
  assert.deepEqual(issues(unknown), [['pages.0.steps.0.ops.1.part', 'part_missing']])

  // An illustration's named elements take marks like any other part; a name it does not have is refused.
  const illustrated = photoLesson()
  illustrated.pages[0]!.steps[1]!.ops.push({ op: 'emphasize', id: 'meter', mark: 'highlight', part: 'needle' })
  assert.deepEqual(issues(illustrated), [])
  illustrated.pages[0]!.steps[1]!.ops.push({ op: 'emphasize', id: 'meter', mark: 'circle', part: 'dial' })
  assert.deepEqual(issues(illustrated), [['pages.0.steps.1.ops.3.part', 'part_missing']])

  // A region of a photograph has no stroke to trace.
  const traced = photoLesson()
  traced.pages[0]!.steps[1]!.cues = [{ object: 'photo', part: 'coil', track: 'trace', from: 0, to: 1, at: 0, until: 1 } as never]
  assert.deepEqual(issues(traced), [['pages.0.steps.1.cues.0', 'motion_target']])
})

test('parts belong to a lesson page; an image on a board has none', () => {
  const box = { x: 0, y: 0, width: 200, height: 100 }
  const item = { id: '0193f6b2-6c1e-7a00-8000-000000000002', kind: 'image', box, media, alt: 'A photo' }
  assert.ok(boardObject('board').safeParse(item).success)
  const parts = [{ id: 'aux', text: 'Auxiliary contact', shape: 'rectangle', box: { x: 0, y: 0, width: 10, height: 10 } }]
  assert.equal(boardObject('board').safeParse({ ...item, parts }).success, false)
})
