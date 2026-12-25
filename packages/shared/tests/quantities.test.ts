import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardObject } from '../src/board/board-object-schema.ts'
import { lessonDocument, learnerLesson, type LessonObject } from '../src/lesson/lesson.ts'
import { lessonScene } from '../src/lesson/lesson-scene.ts'
import { positionOf } from '../src/lesson/lesson-motion.ts'
import { plotFunction, quantityExpression } from '../src/board/plot-expression.ts'
import { expressionNames, plotExpressionChars, plotLimits } from '../src/board/plot.ts'

type Draft = Record<string, unknown> & { id: string }
/** A page of a figure and a panel with these objects, all added by its first step, whose cues and later steps may be given. */
const page = (objects: Draft[], { cues, steps = [] }: { cues?: object[]; steps?: object[] } = {}) => ({
  version: 1, lang: 'en', pages: [{
    id: 'p1', regions: [{ id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'panel', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }],
    objects, steps: [{ id: 's1', say: 'Look here.', ops: objects.map(({ id }) => ({ op: 'add', id })), ...cues && { cues } }, ...steps],
  }],
})
const box = { x: 10, y: 10, width: 40, height: 40 }
const arm = { id: 'arm', region: 'figure', kind: 'line', points: [0, 50, 100, 50], box }
const slider = (id: string, more: object = {}) => ({ id, region: 'panel', kind: 'control', input: 'slider', text: id, initial: 0, ...more })
const readout = (id: string, value: string) => ({ id, region: 'panel', kind: 'readout', text: id, value })
/** The reasons a lesson is refused for, each with its place in the page. */
const refusals = (lesson: object) => lessonDocument.safeParse(lesson).error?.issues.map(issue =>
  [issue.path.slice(2).join('.'), ((issue as { params?: { reason?: string } }).params ?? {}).reason ?? issue.code]) ?? []
const sceneOf = (lesson: object) => lessonScene(learnerLesson(lessonDocument.parse(lesson)))

test('an expression names quantities beside its functions, constants, numbers and the x of a plot', () => {
  assert.deepEqual(expressionNames('10 (1 - 0.07 apart) sin(2angle pi / 180) + 1e3 v1 + max(apart, e)'), ['apart', 'angle', 'v1'])
  assert.deepEqual(expressionNames('gain sin(x)', true), ['gain'])
  assert.deepEqual(expressionNames('gain sin(x)'), ['gain', 'x'])
  assert.equal(quantityExpression('10 gap / 2')({ gap: 3 }), 15)
  assert.ok(Number.isNaN(quantityExpression('1 / gap')({ gap: 0 })))
  assert.equal(plotFunction('gain x')(4, { gain: 2 }), 8)
})

test('a control with a range stands for a quantity, which readouts work out from in their order', () => {
  const lesson = page([arm, slider('amps', { range: [0, 5], bindings: [{ object: 'arm', track: 'rotate', from: 0, to: 90 }] }), slider('ohms', { range: [10, 20], input: 'switch' }),
    readout('volts', 'amps ohms'), readout('watts', 'volts amps')], { cues: [{ object: 'amps', track: 'value', at: 0, until: 1, from: 0, to: 0.4 }] })
  const scene = sceneOf(lesson)
  assert.deepEqual(scene.at(1, () => 1).quantities(), { amps: 2, ohms: 10, volts: 20, watts: 40 })
  // They follow the narration as it plays and the learner's own hand alike.
  assert.equal(scene.at(1, () => 0.5).quantities().volts, 10)
  assert.deepEqual(scene.at(1, () => 1, new Map([['amps', 1], ['ohms', 1]])).quantities(), { amps: 5, ohms: 20, volts: 100, watts: 500 })
  assert.deepEqual(scene.at(0, () => 0).quantities(), {})
  assert.equal(positionOf([10, 20], 15), 0.5)
  assert.equal(positionOf([10, 20], 99), 1)
})

test('the order of a page is the author\'s: a readout may stand before the control it names', () => {
  assert.deepEqual(sceneOf(page([readout('double', '2 gap'), slider('gap', { range: [0, 4], initial: 0.5 })])).at(1, () => 1).quantities(), { gap: 2, double: 4 })
})

test('what a step is yet to erase keeps its numbers until it goes', () => {
  // Only what lies in a figure may go partway through a step.
  const inFigure = { region: 'figure', box }
  const lesson = page([slider('gap', { range: [0, 4], ...inFigure }), { ...readout('double', '2 gap'), ...inFigure }], {
    cues: [{ object: 'gap', track: 'value', at: 0, until: 1, from: 0, to: 0.5 }],
    steps: [{ id: 's2', say: 'Both go.', ops: [{ op: 'erase', id: 'double', at: 0.5 }, { op: 'erase', id: 'gap', at: 0.5 }] }],
  })
  assert.deepEqual(sceneOf(lesson).at(2, () => 0.2).quantities(), { gap: 2, double: 4 })
})

test('a control moves objects by expressions of the page\'s quantities, within what each track takes', () => {
  const lesson = page([arm, slider('angle', { range: [-360, 360], initial: 0.5,
    computed: [{ object: 'arm', track: 'x', value: '40 sin(angle pi / 180)' }, { object: 'arm', track: 'opacity', value: 'angle' }, { object: 'arm', track: 'scaleY', value: '1 / angle', pivot: [50, 50] }] })])
  const pose = (position: number) => sceneOf(lesson).at(1, () => 1, new Map([['angle', position]])).presentation('arm')!()
  assert.deepEqual(pose(0.625), { x: 40, opacity: 1, scaleY: 1 / 90, pivot: [50, 50] })
  assert.deepEqual(pose(0.5), { x: 0, opacity: 0, scaleY: undefined, pivot: [50, 50] })
  // Two writers of one track, computed or not, are refused.
  const twice = page([arm, slider('angle', { range: [0, 1], bindings: [{ object: 'arm', track: 'x', from: 0, to: 10 }], computed: [{ object: 'arm', track: 'x', value: 'angle' }] })])
  assert.deepEqual(refusals(twice), [['steps.0.ops', 'motion_target']])
})

test('an expression names only quantities its page has, on the board while it is used', () => {
  assert.deepEqual(refusals(page([slider('gap', { range: [0, 1] }), readout('area', 'gap width')])), [['objects.1.value', 'quantity_missing']])
  // A control without a range has no value to give, and a readout uses only those before it, so never itself.
  assert.deepEqual(refusals(page([arm, slider('gap', { bindings: [{ object: 'arm', track: 'x', from: 0, to: 10 }] }), readout('area', '2 gap')])), [['objects.2.value', 'quantity_missing']])
  assert.deepEqual(refusals(page([slider('gap', { range: [0, 1] }), readout('area', 'gap + twice'), readout('twice', '2 area')])), [['objects.1.value', 'quantity_missing']])
  assert.deepEqual(refusals(page([slider('gap', { range: [0, 1] }), readout('area', 'area + gap')])), [['objects.1.value', 'quantity_missing']])
  const erased = page([slider('gap', { range: [0, 1] }), readout('area', '2 gap')], { steps: [{ id: 's2', say: 'Gone.', ops: [{ op: 'erase', id: 'gap' }] }] })
  assert.deepEqual(refusals(erased), [['steps.1.ops', 'quantity_off']])
  assert.deepEqual(refusals(page([slider('gap', { range: [0, 1] })])), [['objects.0', 'control_unused']])
  assert.deepEqual(refusals(page([slider('gap', { range: [1, 0] }), readout('area', '2 gap')]))[0], ['objects.0.range', 'axis_order'])
  assert.equal(refusals(page([slider('gap', { range: [0, 1] }), readout('area', 'import(gap)')]))[0]![1], 'plot_expression')
})

test('a plot of a page draws curves and a point by its quantities, on axes of its own', () => {
  const plot = (more: object) => ({ id: 'curve', region: 'figure', kind: 'plot', box, x: [0, 10], graphs: [{ fn: 'gain x' }, { at: ['time', 'gain time'], drag: true }], ...more })
  const sliders = [slider('gain', { range: [0, 2] }), slider('time', { range: [0, 10] })]
  assert.deepEqual(refusals(page([...sliders, plot({ y: [0, 20] })])), [])
  assert.deepEqual(refusals(page([...sliders, plot({})])), [['objects.2.y', 'plot_needs_range']])
  assert.deepEqual(refusals(page([...sliders, plot({ y: [0, 20], graphs: [{ at: ['2 time', 'gain'] }, { at: ['2 time', 'gain + 1'], drag: true }] })])), [['objects.2.graphs.1.drag', 'point_drag']])
  // A board's plot stands alone, so it names nothing.
  const onBoard = { ...plot({ y: [0, 20] }), id: '01a25000-0000-7000-8000-000000000001', region: undefined, box: { x: 0, y: 0, width: 200, height: 200 } }
  assert.equal(boardObject('board').safeParse(onBoard).success, false)
})

test('the learner takes hold of a whole object by the control that moves or turns it', () => {
  const held = (binding: object) => page([arm, slider('turn', { bindings: [{ object: 'arm', from: 0, to: 90, drag: true, ...binding }] })])
  const frame = sceneOf(held({ track: 'rotate', pivot: [0, 50] })).at(1, () => 1)
  assert.deepEqual(frame.grips('arm'), [{ control: 'turn', track: 'rotate', from: 0, to: 90, pivot: [0, 50] }])
  assert.deepEqual(sceneOf(held({ track: 'rotate', drag: undefined })).at(1, () => 1).grips('arm'), [])
  assert.deepEqual(refusals(held({ track: 'x', to: 0 })), [['objects.1.bindings.0.drag', 'point_drag']])
  assert.equal(refusals(held({ track: 'opacity', to: 1 }))[0]![1], 'unrecognized_keys')
})

test('every expression of a page counts toward what one save may hold', () => {
  const objects = [readout('a', '12345'), slider('b', { computed: [{ value: '123' }] }), { id: 'c', kind: 'plot', graphs: [{ fn: '12' }, { at: ['1', '2'] }, { points: [[0, 1]] }] }] as unknown as LessonObject[]
  assert.equal(plotExpressionChars(objects), 12)
  assert.equal(plotExpressionChars([{ kind: 'lesson', page: { objects } }, null, { kind: 'plot', graphs: 'x' }]), 12)
  const long = `${'1 + '.repeat((plotLimits.expressionChars - 4) / 4)}gap`
  const many = page([slider('gap', { range: [0, 1] }), ...Array.from({ length: plotLimits.graphs + 1 }, (_, index) => readout(`r${index}`, long))])
  assert.deepEqual((lessonDocument.safeParse(many).error!.issues[0] as { params?: object }).params, { limit: 'plot_expressions_too_long' })
})
