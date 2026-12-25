import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardColors, boardComponents, boardObjectKinds, boardObjectLimits, boardObjectText } from '../src/board-object.ts'
import { boardObject } from '../src/board-object-schema.ts'
import { plotFunction, plotRanges } from '../src/plot-expression.ts'
import { plotLimits } from '../src/plot.ts'
import { boardChangesFields, boardSizes, changesEachItemOnce, inBoardOrder, lessonFrame, lessonPlayerBands, taughtPageFits, taughtPageSpots } from '../src/board.ts'
import { boardLimits } from '../src/limits.ts'
import { lessonPageRatio } from '../src/lesson.ts'
import { newId } from '../src/ids.ts'
import { z } from 'zod'

const id = '01a25000-0000-7000-8000-000000000001'
const media = '01a25000-0000-7000-8000-000000000002'
const onBoard = { id, box: { x: -40, y: 20, width: 120, height: 80 } }
const onPage = { id: 'thing', region: 'figure', box: { x: 10, y: 10, width: 40, height: 30 } }
/** An object on a lesson page. */
const lessonObject = boardObject('page')

/**
 * One valid object of every kind, without its placement, and the placements it may take: headings, callouts, paths and
 * questions are authored on lesson pages; notes, freehand strokes and document viewers belong to the board layer.
 */
const examples: Record<string, { placements: ('page' | 'board')[]; object: Record<string, unknown> }> = {
  illustration: { placements: ['page'], object: { kind: 'illustration', alt: 'Dial', svg: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="5"/></svg>' } },
  model: { placements: ['page'], object: { kind: 'model', alt: 'A lever', parts: [{ id: 'bar', text: 'Bar', shapes: [{ shape: 'box', size: [4, 1, 1], at: [0, 0, 0], color: 'steel' }] }] } },
  scenario: { placements: ['page'], object: { kind: 'scenario', text: 'Motor',
    states: [{ id: 'off', text: 'Off', actions: [{ text: 'Start', to: 'on' }] }, { id: 'on', text: 'On', actions: [] }],
    bindings: [{ object: 'arm', track: 'rotate', from: 0, to: 90, when: ['on'] }] } },
  control: { placements: ['page'], object: { kind: 'control', text: 'Position', input: 'slider', initial: 0,
    bindings: [{ object: 'arm', track: 'rotate', from: 0, to: 90 }] } },
  heading: { placements: ['page'], object: { kind: 'heading', text: 'Ohm’s law' } },
  text: { placements: ['page', 'board'], object: { kind: 'text', text: 'Current is $I = V / R$.' } },
  label: { placements: ['page', 'board'], object: { kind: 'label', text: 'R', color: 'blue' } },
  callout: { placements: ['page'], object: { kind: 'callout', tone: 'key', text: 'Keep the units.' } },
  readout: { placements: ['page'], object: { kind: 'readout', text: 'Speed', value: '3 * 4', unit: 'm/s', decimals: 1 } },
  note: { placements: ['board'], object: { kind: 'note', text: 'Check the sign', color: 'yellow' } },
  rectangle: { placements: ['page', 'board'], object: { kind: 'rectangle', color: 'green', dashed: true } },
  ellipse: { placements: ['page', 'board'], object: { kind: 'ellipse', fill: true } },
  line: { placements: ['page', 'board'], object: { kind: 'line', points: [0, 50, 100, 50] } },
  arrow: { placements: ['page', 'board'], object: { kind: 'arrow', points: [0, 0, 50, 100, 100, 0], color: 'red' } },
  path: { placements: ['page'], object: { kind: 'path', d: 'M0 0 L100 100' } },
  stroke: { placements: ['board'], object: { kind: 'stroke', points: [0, 0, 20, 40, 100, 100], color: 'violet', highlighter: true } },
  image: { placements: ['page', 'board'], object: { kind: 'image', media, alt: 'A resistor' } },
  animation: { placements: ['page'], object: { kind: 'animation', media, alt: 'A motor spinning up', loop: true } },
  document: { placements: ['board'], object: { kind: 'document', document: { materialId: media, revision: 0 }, page: 2 } },
  question: { placements: ['page'], object: { kind: 'question', item: { prompt: 'Which?', interaction: { kind: 'choice', options: [
    { id: 'a', text: 'This', correct: true, feedback: 'Yes' }, { id: 'b', text: 'That', correct: false, feedback: 'No' },
  ] } } } },
  plot: { placements: ['page', 'board'], object: { kind: 'plot', x: [-2, 2], graphs: [{ fn: 'x^2 - 1' }, { points: [[0, -1], [1, 0]] }] } },
  lesson: { placements: ['board'], object: { kind: 'lesson', lang: 'en', page: {
    id: 'page', regions: [{ id: 'words', kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
    objects: [{ id: 'idea', region: 'words', kind: 'text', text: 'One idea.' }],
    steps: [{ id: 'show', say: 'Here it is.', ops: [{ op: 'add', id: 'idea' }] }],
  } } },
}
const example = (kind: string) => examples[kind]!.object

test('each kind of each family is accepted exactly in the placements it may take', () => {
  assert.deepEqual([...boardObjectKinds].sort(), Object.keys(examples).sort())
  const placed = { page: onPage, board: onBoard }
  for (const [kind, { placements, object }] of Object.entries(examples)) {
    for (const placement of ['page', 'board'] as const) {
      const result = boardObject(placement).safeParse({ ...placed[placement], ...object })
      assert.equal(result.success, placements.includes(placement), `${kind} on a ${placement}: ${result.error?.message}`)
    }
  }
})

test('taught pages and loose tutor drawings each admit only the kinds their tool supports', () => {
  const teachable = ['scenario', 'control', 'heading', 'text', 'label', 'callout', 'readout', 'rectangle', 'ellipse', 'line', 'arrow', 'path', 'plot']
  const drawable = ['text', 'label', 'note', 'rectangle', 'ellipse', 'line', 'arrow', 'plot', 'image']
  for (const kind of boardObjectKinds) {
    const { board } = boardComponents[kind]
    assert.equal(board && board.tutorDraw, drawable.includes(kind), kind)
    const page = {
      id: 'example', regions: [{ id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ ...onPage, ...example(kind) }, { ...onPage, ...example('line'), id: 'arm' }],
      steps: [{ id: 'show', say: 'Look.', ops: [{ op: 'add', id: onPage.id }, { op: 'add', id: 'arm' }] }],
    }
    const result = boardObject('board').safeParse({ ...onBoard, kind: 'lesson', lang: 'en', page })
    assert.equal(result.success, teachable.includes(kind), kind)
  }
})

test('a page object is placed in a region in percent; a board object at board coordinates with a UUID', () => {
  assert.equal(lessonObject.safeParse({ ...onBoard, ...example('text') }).success, false)
  assert.equal(boardObject('board').safeParse({ ...onPage, ...example('text') }).success, false)
  assert.equal(boardObject('board').safeParse({ ...onBoard, box: { ...onBoard.box, width: 4 }, ...example('text') }).success, false)
  assert.equal(lessonObject.safeParse({ ...onPage, box: { x: 70, y: 0, width: 40, height: 10 }, ...example('text') }).success, false)
  assert.equal(lessonObject.safeParse({ id: 'flowing', region: 'notes', ...example('text') }).success, true)
})

test('one palette for every kind and placement', () => {
  for (const color of boardColors) {
    assert.equal(lessonObject.safeParse({ ...onPage, ...example('label'), color }).success, true)
    assert.equal(boardObject('board').safeParse({ ...onBoard, ...example('label'), color }).success, true)
  }
  assert.equal(boardObject('board').safeParse({ ...onBoard, ...example('label'), color: 'mint' }).success, false)
  assert.equal(lessonObject.safeParse({ ...onPage, ...example('label'), color: 'accent' }).success, false)
  const label = lessonObject.parse({ ...onPage, kind: 'label', text: 'R' })
  assert.equal(label.kind === 'label' && label.color, 'ink')
})

test('an image names its stored file the same way on a page and on the board', () => {
  const page = lessonObject.parse({ ...onPage, ...example('image') })
  const board = boardObject('board').parse({ ...onBoard, ...example('image') })
  assert.equal(page.kind === 'image' && page.media, media)
  assert.equal(board.kind === 'image' && board.media, media)
  assert.equal(boardObject('board').safeParse({ ...onBoard, kind: 'image', media: 'picture.png' }).success, false)
  // Only an image names a stored file, and it always does.
  assert.equal(boardObject('board').safeParse({ ...onBoard, kind: 'image', alt: 'A resistor' }).success, false)
  assert.equal(boardObject('board').safeParse({ ...onBoard, ...example('rectangle'), media }).success, false)
  assert.equal(boardObjectText(board), 'A resistor')
})

test('points are x, y pairs in percent of the box, and a question needs a correct option', () => {
  assert.equal(boardObject('board').safeParse({ ...onBoard, kind: 'line', points: [0, 0, 100] }).success, false)
  assert.equal(boardObject('board').safeParse({ ...onBoard, kind: 'line', points: [0, 0, 120, 0] }).success, false)
  const wrong = { kind: 'question', item: { prompt: 'Which?', interaction: { kind: 'choice', options: [{ text: 'This' }, { text: 'That' }] } } }
  assert.deepEqual(lessonObject.safeParse({ ...onPage, ...wrong }).error?.issues.map(issue => issue.path.join('.')), ['item.interaction.options'])
  assert.equal(boardObjectText(lessonObject.parse({ ...onPage, ...example('question') })), 'Which?\n\n- A. This\n- B. That')
})

test('a board save takes board objects without evidence and ids removed, changing each item once', () => {
  const save = z.strictObject(boardChangesFields).refine(changesEachItemOnce)
  const items = [{ ...onBoard, ...example('note') }, { ...onBoard, id: media, ...example('stroke') }]
  assert.equal(save.safeParse({ put: items, remove: [] }).success, true)
  assert.equal(save.safeParse({ put: [items[0]], remove: [items[0]!.id] }).success, false)
  assert.equal(save.safeParse({ put: [items[0], items[0]], remove: [] }).success, false)
  assert.equal(save.safeParse({ put: [{ ...items[0], evidence: [] }], remove: [] }).success, false)
  assert.equal(save.safeParse({ put: [], remove: ['not an id'] }).success, false)
})

test('a board\'s items are in the order they were made', () => {
  const [first, second, third] = [newId(), newId(), newId()]
  assert.deepEqual(inBoardOrder([{ id: third }, { id: first }, { id: second }]).map(item => item.id), [first, second, third])
})

test('a plot draws arithmetic of x over a range, and reads as its functions and points', () => {
  const plot = (fields: object) => boardObject('board').safeParse({ ...onBoard, ...example('plot'), ...fields })
  for (const fn of ['sin(2 pi x) / x', 'log(x, 2) + e^x', 'max(abs(x), 1)', '2x']) assert.equal(plot({ graphs: [{ fn }] }).success, true, fn)
  for (const fn of ['import({})', 'f(x) = x', 'y', 'x[1]', '"x"', 'cos(x', 'max(x)', 'x > 1 ? 1 : 0', 'evaluate("1")', `${'x + '.repeat(plotLimits.expressionChars / 4)}x`]) {
    assert.equal(plot({ graphs: [{ fn }] }).success, false, fn)
  }
  assert.equal(plot({ x: [2, -2] }).success, false)
  assert.equal(plot({ graphs: [] }).success, false)
  assert.equal(plot({ graphs: Array.from({ length: plotLimits.graphs }, () => ({ fn: 'x' })) }).success, true)
  assert.equal(plot({ graphs: Array.from({ length: plotLimits.graphs + 1 }, () => ({ fn: 'x' })) }).success, false)
  const parsed = boardObject('board').parse({ ...onBoard, ...example('plot'), xLabel: 'time' })
  assert.equal(boardObjectText(parsed), 'time\ny = x^2 - 1\n(0, -1) (1, 0)')
})

test('a plot evaluates its functions as closures, with gaps where they have no value, and fits its graphs without a y range', () => {
  const f = plotFunction('sqrt(x) + log(x, 2)')
  assert.equal(f(4), 4)
  assert.ok(Number.isNaN(f(-1)))
  assert.deepEqual(plotRanges({ x: [0, 2], graphs: [{ fn: '2 x' }] }).y, [-0.4, 4.4])
  assert.deepEqual(plotRanges({ x: [0, 2], y: [-1, 1], graphs: [{ fn: '2 x' }] }).y, [-1, 1])
  assert.deepEqual(plotRanges({ x: [0, 1], graphs: [{ fn: '3' }] }).y, [2, 4])
})

test('a taught page is one page of the lesson format, checked like a lesson, without questions or images', () => {
  const lesson = example('lesson') as { page: { objects: object[]; steps: object[] } }
  const taught = (page: object) => boardObject('board').safeParse({ ...onBoard, ...lesson, page: { ...lesson.page, ...page } })
  assert.equal(taught({}).success, true)
  assert.equal(boardObject('board').safeParse({ ...onBoard, ...lesson, lang: undefined }).success, false)
  assert.match(taught({ steps: [{ id: 'show', say: 'Gone', ops: [{ op: 'erase', id: 'idea' }] }] }).error?.message ?? '', /not on the board yet/)
  assert.match(taught({ steps: [{ id: 'idea', say: 'Twice', ops: [{ op: 'add', id: 'idea' }] }] }).error?.message ?? '', /used twice/)
  assert.equal(taught({ objects: [...lesson.page.objects, { id: 'ask', region: 'words', ...example('question') }] }).success, false)
  assert.equal(taught({ objects: [...lesson.page.objects, { id: 'pic', region: 'words', ...example('image') }] }).success, false)
  assert.equal(boardObjectText(boardObject('board').parse({ ...onBoard, ...lesson })), 'Here it is.')
})

test('a taught page is its 16:10 page with the bands the browser lays out around it', () => {
  const { caption, subtitles, controls } = lessonPlayerBands
  assert.equal(boardSizes.lesson.height, boardSizes.lesson.width / lessonPageRatio + caption + subtitles + controls)
})

test('page placement keeps the learner’s view, selection, and the whole lecture row clear', () => {
  const view = { x: -500, y: -500, width: 1000, height: 1000 }
  const { width, height } = boardSizes.lesson
  const gap = boardLimits.layoutGap
  const blank = taughtPageSpots([], [], view)
  assert.deepEqual(blank[0], { x: -width / 2, y: -height / 2 })
  const frame = { x: 2400, y: 0, width: lessonFrame.width, height: lessonFrame.height }
  const first = taughtPageSpots([], [], view, frame)[0]!
  assert.deepEqual(first, { x: frame.x, y: frame.height + gap })
  const kept = boardObject('board').parse({ ...example('lesson'), id, box: { ...first, width, height } })
  const next = taughtPageSpots([kept], [id], view, frame)
  assert.deepEqual(next[0], { x: first.x + width + gap, y: first.y })
  assert.ok(next.length <= boardLimits.pageSpots)
  assert.equal(new Set(next.map(spot => JSON.stringify(spot))).size, next.length)
  assert.ok(next.every(spot => taughtPageFits(spot, true)))
  assert.equal(taughtPageFits({ x: 9600, y: 80 }, true), false)
  assert.equal(taughtPageFits({ x: 0, y: -height - lessonFrame.title }, true), false)
  assert.equal(taughtPageFits({ x: boardObjectLimits.coordinate, y: 0 }, false), false)
})
