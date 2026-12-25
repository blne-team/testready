import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lessonDocument, learnerLesson } from '../src/lesson/lesson.ts'
import { lessonScene } from '../src/lesson/lesson-scene.ts'
import { readAnimation } from '../src/board/lottie.ts'
import { lessonMediaFits, lessonMediaKind } from '../src/lesson/lesson-media.ts'

const media = '01928c3a-0000-7000-8000-000000000001'
const box = { x: 0, y: 0, width: 100, height: 100 }

/** A page with a stored animation, a slider that scrubs it, and a step whose narration plays it. */
function lessonWithAnimation() {
  return {
    version: 1, lang: 'en',
    pages: [{ id: 'spin', regions: [
      { id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } },
      { id: 'panel', kind: 'flow', box: { x: 60, y: 0, width: 40, height: 100 } },
    ], objects: [
      { id: 'motor', kind: 'animation', region: 'figure', box, media, alt: 'A motor spinning up' },
      { id: 'speed', kind: 'control', region: 'panel', input: 'slider', initial: 0, text: 'Time',
        bindings: [{ object: 'motor', track: 'value', from: 0, to: 1 }] },
    ], steps: [
      { id: 'play', say: 'Watch it start.', ops: [{ op: 'add', id: 'motor' }],
        cues: [{ object: 'motor', track: 'value', from: 0, to: 1, at: 0, until: 1 }, { object: 'motor', track: 'opacity', from: 0, to: 1, at: 0, until: 0.2 }] },
      { id: 'scrub', say: 'Now move it yourself.', ops: [{ op: 'add', id: 'speed' }] },
    ] }],
  }
}

test('a cue plays an animation with the narration, and a slider scrubs it afterwards', () => {
  const scene = lessonScene(learnerLesson(lessonDocument.parse(lessonWithAnimation())))
  const playing = scene.at(1, () => 0.5)
  assert.deepEqual(playing.presentation('motor')!(), { value: 0.5, opacity: 1 })
  const inputs = new Map([['speed', 0.25]])
  assert.equal(scene.at(2, () => 0, inputs).presentation('motor')!().value, 0.25)
})

test('an animation is described or decorative, and a binding never drives a control', () => {
  const silent = lessonWithAnimation()
  delete (silent.pages[0]!.objects[0] as { alt?: string }).alt
  const issues = (document: unknown) => lessonDocument.safeParse(document).error?.issues.map(issue => (issue as { params?: { reason?: string } }).params?.reason)
  assert.deepEqual(issues(silent), ['alt_needed'])
  const chained = lessonWithAnimation()
  chained.pages[0]!.objects.push({ id: 'other', kind: 'control', region: 'figure', box, input: 'slider', initial: 0, text: 'Other',
    bindings: [{ object: 'speed', track: 'value', from: 0, to: 1 }] } as never)
  assert.ok(issues(chained)?.includes('motion_target'))
  const traced = lessonWithAnimation()
  traced.pages[0]!.steps[0]!.cues!.push({ object: 'motor', track: 'trace', from: 0, to: 1, at: 0, until: 1 } as never)
  assert.ok(issues(traced)?.includes('motion_target'))
})

test('a lesson plays a Lottie animation only when it loads nothing from elsewhere', () => {
  const lottie = { v: '5.7.4', fr: 30, ip: 0, op: 90, w: 512, h: 288, layers: [] }
  assert.deepEqual(readAnimation(lottie), { width: 512, height: 288, rate: 30, first: 0, end: 90 })
  const pixel = 'data:image/png;base64,iVBORw0KGgo='
  assert.ok(readAnimation({ ...lottie, assets: [{ id: 'img', w: 1, h: 1, e: 1, p: pixel }, { id: 'comp', layers: [] }] }))
  for (const assets of [[{ id: 'img', u: 'images/', p: 'img_0.png', e: 0 }], [{ id: 'img', e: 1, p: 'https://example.org/a.png' }]]) {
    assert.equal(readAnimation({ ...lottie, assets }), undefined)
  }
  assert.equal(readAnimation({ ...lottie, fonts: { list: [{ fName: 'Roboto', fPath: 'https://fonts.example/roboto.css' }] } }), undefined)
  assert.equal(readAnimation({ ...lottie, op: 0 }), undefined)
  assert.equal(readAnimation('{}'), undefined)
})

test('a lecture file is an image or an animation by its media type, and its first bytes must agree', () => {
  assert.equal(lessonMediaKind('image/webp'), 'image')
  assert.equal(lessonMediaKind('application/json'), 'animation')
  assert.equal(lessonMediaKind('image/svg+xml'), undefined)
  assert.ok(lessonMediaFits('image/png', '\x89PNG\r\n\x1a\n\0\0\0\r'))
  assert.ok(!lessonMediaFits('image/png', 'GIF89a......'))
  assert.ok(lessonMediaFits('application/json', '\xef\xbb\xbf {"v":"5.7'))
  assert.ok(!lessonMediaFits('application/json', '<svg xmlns='))
})
