import { test } from 'node:test'
import assert from 'node:assert/strict'
import { illustrationAttributes, illustrationLimits, readIllustration } from '../src/board/illustration.ts'
import { learnerLesson, lessonDocument } from '../src/lesson/lesson.ts'
import { lessonScene } from '../src/lesson/lesson-scene.ts'

const svg = `<svg viewBox="0 0 160 80" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="case"><stop stop-color="#333"/><stop offset="1" stop-color="#555"/></linearGradient></defs>
  <rect width="160" height="80" fill="url(#case)"/>
  <g id="needle" transform="translate(80 60)"><path d="M0 0 L-32 -30" stroke="white"/></g>
  <path id="lead" d="M10 70H150" stroke="red"/>
  <text x="80" y="20">V &amp; A</text>
</svg>`
function documentWithMeter() {
  return {
    version: 1, lang: 'en',
    pages: [{ id: 'work', regions: [
      { id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 50, height: 100 } },
      { id: 'panel', kind: 'flow', box: { x: 50, y: 0, width: 50, height: 100 } },
    ], objects: [
      { id: 'meter', kind: 'illustration', region: 'figure', box: { x: 0, y: 0, width: 100, height: 100 }, alt: 'Meter with a moving needle', svg },
      { id: 'dial', kind: 'control', region: 'panel', input: 'slider', initial: 0, text: 'Voltage',
        bindings: [{ object: 'meter', part: 'needle', track: 'rotate', from: 0, to: 90, pivot: [100, 100] }] },
    ], steps: [
      { id: 'show', say: 'Watch the needle.', ops: [{ op: 'add', id: 'meter' }, { op: 'add', id: 'dial' }], cues: [
        { object: 'meter', part: 'lead', track: 'trace', from: 0, to: 1, at: 0, until: 1 },
        { object: 'meter', track: 'scaleX', from: .5, to: 1, at: 0, until: 1, ease: 'steady' },
        { object: 'dial', track: 'value', from: 0, to: 1, at: 0, until: 1 },
      ] },
      { id: 'hold', say: 'Read the result.', ops: [] },
      { id: 'again', say: 'Start again.', ops: [{ op: 'erase', id: 'dial' }, { op: 'erase', id: 'meter' }, { op: 'add', id: 'meter' }] },
    ] }],
  }
}

test('one timeline handles the whole figure, named parts and learner overrides independently', () => {
  const scene = lessonScene(learnerLesson(lessonDocument.parse(documentWithMeter())))
  const inputs = new Map<string, number>()
  let time = .25
  const first = scene.at(1, () => time, inputs)
  const lead = first.presentation('meter', 'lead')!
  const needle = first.presentation('meter', 'needle')!
  assert.equal(lead().trace, .25)
  assert.equal(first.presentation('meter')!().scaleX, .625)
  assert.deepEqual(needle(), { rotate: 22.5, pivot: [100, 100] })
  inputs.set('dial', .75)
  assert.equal(needle().rotate, 67.5)
  assert.equal(lead().trace, .25)
  inputs.clear()
  time = 1
  const held = scene.at(2, () => assert.fail('settled figures must not use the clock'))
  assert.deepEqual(held.presentation('meter', 'needle')!(), needle())
  assert.deepEqual(held.presentation('meter', 'lead')!(), lead())
  const reset = scene.at(3, () => 0)
  assert.equal(reset.presentation('meter', 'lead'), undefined)
  assert.equal(reset.presentation('meter', 'needle'), undefined)
  assert.equal(reset.presentation('meter'), undefined)
})

test('bindings and cues validate part names, trace geometry and exclusive ownership', () => {
  const doc = documentWithMeter()
  const page = doc.pages[0]!
  const cue = page.steps[0]!.cues![0]!
  for (const part of ['missing', 'case', 'needle']) {
    cue.part = part
    assert.equal(lessonDocument.safeParse(doc).success, false)
  }
  cue.track = 'rotate'
  assert.equal(lessonDocument.safeParse(doc).success, false)
  cue.part = 'lead'
  assert.ok(lessonDocument.safeParse(doc).success)
  page.objects[1]!.bindings![0]!.part = 'missing'
  assert.equal(lessonDocument.safeParse(doc).success, false)
  page.steps = [{ id: 'unused', ops: [], say: '' }]
  assert.equal(lessonDocument.safeParse(doc).success, false)
})

test('illustrations keep paints local to each mount and text is data', () => {
  const { root, parts } = readIllustration(svg)!
  assert.equal(parts.get('needle'), 'g')
  const box = root.children[1]!
  assert.notEqual(typeof box, 'string')
  if (typeof box === 'string') return
  assert.equal(illustrationAttributes(box, 'a-').fill, 'url(#a-case)')
  assert.equal(illustrationAttributes(box, 'b-').fill, 'url(#b-case)')
  assert.equal(box.attributes.fill, 'url(#case)')
  assert.match(JSON.stringify(root), /V & A/)
})

test('definitions are reached by local references of their kind, and only drawn elements are parts', () => {
  const drawing = readIllustration(`<svg viewBox="0 0 100 50">
    <defs><clipPath id="round"><circle id="disc" cx="25" cy="25" r="20"/></clipPath>
      <filter id="soft"><feGaussianBlur stdDeviation="1"/></filter><path id="tip" d="M0 0L4 2L0 4z"/>
      <marker id="head" viewBox="0 0 4 4" refX="4" refY="2" orient="auto"><use href="#tip"/></marker></defs>
    <rect id="face" width="50" height="50" clip-path="url(#round)" filter="url(#soft)"/>
    <path id="lead" d="M50 25H95" stroke="#000" marker-end="url(#head)"/><use id="again" href="#face" x="50"/>
  </svg>`)
  assert.ok(drawing)
  assert.deepEqual([...drawing.parts.keys()].sort(), ['again', 'face', 'lead'])
  const [face] = drawing.root.children.filter(node => typeof node !== 'string' && node.attributes.id === 'face')
  const again = drawing.root.children.find(node => typeof node !== 'string' && node.attributes.id === 'again')
  if (!face || typeof face === 'string' || !again || typeof again === 'string') return assert.fail('parts are drawn')
  assert.deepEqual(illustrationAttributes(face, 'm-'), { id: 'm-face', width: '50', height: '50', 'clip-path': 'url(#m-round)', filter: 'url(#m-soft)' })
  assert.equal(illustrationAttributes(again, 'm-').href, '#m-face')
})

test('the SVG vocabulary rejects active content, external resources and unbounded trees', () => {
  for (const content of [
    '<script/>', '<foreignObject/>', '<animate/>', '<image href="https://example.org/x"/>', '<g onclick="x"/>',
    '<rect style="fill:red"/>', '<rect fill="url(https://example.org)"/>', '<path fill="url(#absent)"/>',
    '<text><![CDATA[omitted]]></text>', '<use href="other.svg#a"/>', '<use href="#absent"/>', '<rect clip-path="url(#absent)"/>',
    '<defs><linearGradient id="g"/></defs><rect filter="url(#g)"/>', '<defs><filter id="f"><feImage href="#x"/></filter></defs>',
    '<rect mask="url(https://example.org/m)"/>', '<rect clip-path="circle(50%)"/>', '<defs><clipPath id="c"><g/></clipPath></defs>', '<g id="a"/><g id="a"/>', '<g>', '<svg/>', '<circle/>'.repeat(illustrationLimits.elements),
    '<g>'.repeat(illustrationLimits.depth) + '</g>'.repeat(illustrationLimits.depth),
  ]) assert.equal(readIllustration(`<svg viewBox="0 0 2 2">${content}</svg>`), undefined)
  assert.equal(readIllustration('<!DOCTYPE svg><svg viewBox="0 0 2 2"/>'), undefined)
  assert.equal(readIllustration('<svg viewBox="0 0 0 2"/>'), undefined)
})
