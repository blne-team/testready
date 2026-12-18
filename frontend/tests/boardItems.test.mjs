import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { runnerImport } from 'vite'
import { boardComponents, boardObject, boardObjectLimits, boardTextParts, newId, plotExpressionChars, plotLimits, requestBodyLimits } from '@testready/shared'

/**
 * A learner's board in the browser: what a save sends (`board/boardChanges.ts`), a pen stroke as the items it takes
 * (`board/useBoardGestures.ts`), and an excerpt as the text items it takes (`boardTextParts`, `board/board-map.ts`).
 */
const load = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } } })).module
const { boardChanges, boardSaves, mergeBoards, withChanges } = await load('/src/features/learning/board/boardChanges.ts')
const { strokesOf } = await load('/src/features/learning/board/useBoardGestures.ts')
const { boardLayout, isObjectItem, excerptSize, cameraFlightMs, transcriptFrame } = await load('/src/features/learning/board/board-map.ts')

const note = (text = 'A note') => ({ id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text, color: 'yellow' })

test('the board and transcript route interactive viewers separately and preserve fixed aspect ratios', () => {
  for (const member of boardObject('board').options) {
    const kind = member.shape.kind.value
    assert.equal(isObjectItem({ kind }), !['document', 'lesson'].includes(kind), kind)
    assert.equal(boardComponents[kind].board.resize === 'proportional', ['image', 'document', 'lesson'].includes(kind), kind)
  }
})

test('a save sends only what changed since the board was saved, in saves within their limit', () => {
  const items = Array.from({ length: 2000 }, () => note('x'.repeat(boardObjectLimits.textChars)))
  const saved = new Map(items.map(item => [item.id, item]))
  const moved = { ...items[3], box: { ...items[3].box, x: 40 } }
  const added = note('New')
  const changes = boardChanges(saved, [...items.slice(0, 3), moved, ...items.slice(5), added])
  assert.deepEqual(changes, { put: [moved, added], remove: [items[4].id] })
  // A board of 2,000 large items saves in as many saves as its bytes take, each within the body limit, in order.
  const all = boardChanges(new Map(), items)
  const saves = boardSaves(all)
  assert.ok(saves.length > 1)
  for (const save of saves) assert.ok(new TextEncoder().encode(JSON.stringify({ revision: 2 ** 40, ...save })).length <= requestBodyLimits.board)
  assert.deepEqual(saves.flatMap(save => save.put), items)
  assert.deepEqual(boardChanges(saves.reduce(withChanges, new Map()), items), { put: [], remove: [] })
})

test('a save carries the expressions of at most one save\'s plots, however few bytes they take', () => {
  const fn = `${'1 + '.repeat((plotLimits.expressionChars - 1) / 4)}x`
  const plot = () => ({ id: newId(), kind: 'plot', box: { x: 0, y: 0, width: 400, height: 300 }, x: [-5, 5], grid: false,
    graphs: Array.from({ length: plotLimits.graphs }, () => ({ fn, color: 'blue' })) })
  const plots = [plot(), plot(), plot()]
  assert.ok(boardObject('board').safeParse(plots[0]).success)
  const saves = boardSaves({ put: [...plots, note('Beside them')], remove: [] })
  assert.deepEqual(saves.map(save => save.put.length), [1, 1, 2])
  for (const save of saves) assert.ok(plotExpressionChars(save.put) <= plotLimits.saveExpressionChars)
})

test('changes merge with a board saved elsewhere, a conflict only where both changed one item', () => {
  const [a, b, c] = [note('a'), note('b'), note('c')]
  const local = [{ ...a, text: 'mine' }, b]
  const remote = [a, { ...b, text: 'theirs' }, c]
  assert.deepEqual(mergeBoards([a, b], local, remote, true), { items: [{ ...a, text: 'mine' }, { ...b, text: 'theirs' }, c], conflicts: 0 })
  assert.equal(mergeBoards([a], [{ ...a, text: 'mine' }], [{ ...a, text: 'theirs' }], false).conflicts, 1)
})

test('a long pen stroke goes on in consecutive valid strokes, each starting where the one before ends', () => {
  // A spiral of 6,000 points over 6,000 board units: longer and wider than one stroke holds.
  const world = Array.from({ length: 6000 }, (_, index) => [index + 100 * Math.cos(index / 20), 3000 + index / 2 * Math.sin(index / 50)]).flat()
  const strokes = strokesOf(world, false, newId)
  assert.ok(strokes.length > 3)
  for (const stroke of strokes) assert.equal(boardObject('board').safeParse(stroke).success, true, JSON.stringify(stroke.box))
  const worldPoints = stroke => stroke.points.flatMap((value, index) => index % 2
    ? [stroke.box.y + value / 100 * stroke.box.height] : [stroke.box.x + value / 100 * stroke.box.width])
  const ends = strokes.map(worldPoints)
  for (let index = 1; index < ends.length; index++) {
    assert.ok(Math.abs(ends[index][0] - ends[index - 1].at(-2)) < 0.5 && Math.abs(ends[index][1] - ends[index - 1].at(-1)) < 0.5)
  }
  // Every point drawn is kept: the strokes hold the stroke's points, each joint once more.
  assert.equal(ends.reduce((total, points) => total + points.length, 0), world.length + (strokes.length - 1) * 2)
  // A single step longer than one item is drawn through points in between.
  const jump = strokesOf([0, 0, 10_000, 0], true, newId)
  assert.ok(jump.length > 1 && jump.every(stroke => stroke.highlighter && boardObject('board').safeParse(stroke).success))
})

test('a long excerpt takes as many text items as it needs, split between sentences, with nothing left out', () => {
  const sentence = 'The transformer steps the voltage down in proportion to its turns. '
  const text = sentence.repeat(Math.ceil(2.5 * boardObjectLimits.textChars / sentence.length))
  const parts = boardTextParts(text, 'en')
  assert.equal(parts.length, 3)
  assert.ok(parts.every(part => part.length <= boardObjectLimits.textChars && part.endsWith('turns.')))
  assert.equal(parts.join(' '), text.trim())
  assert.deepEqual(boardTextParts('Short.', 'en'), ['Short.'])
  // A run without sentences or spaces is split by characters.
  assert.deepEqual(boardTextParts('x'.repeat(boardObjectLimits.textChars + 1), 'en').map(part => part.length), [boardObjectLimits.textChars, 1])
  // Each part's box is tall enough for its text, within an item's largest side.
  assert.ok(excerptSize(parts[0]).height > excerptSize('Short.').height)
  assert.ok(excerptSize(parts[0]).height <= boardObjectLimits.dimension)
})

test('the board presents a whole exchange where possible and starts a long reply at its question', () => {
  const { margin, readableZoom } = boardLayout
  const screen = 600 + margin * 2
  assert.deepEqual(transcriptFrame(200, screen, 0), { y: 0, height: 200 })
  assert.deepEqual(transcriptFrame(2000, screen), { y: 1400, height: 600 })
  assert.deepEqual(transcriptFrame(2000, screen, 1350 + margin), { y: 1350, height: 650 })
  const long = transcriptFrame(3000, screen, 1300)
  assert.equal(long.y, 1300 - margin)
  assert.equal(long.height, 600 / readableZoom)
})

test('the camera follows the tutor above the controls until the learner moves the view', async t => {
  const { useBoardCamera } = await load('/src/features/learning/board/useBoardCamera.ts')
  const scope = effectScope()
  const preview = ref([])
  const controls = ref(80)
  let frame
  globalThis.requestAnimationFrame = callback => { frame = callback; return 1 }
  globalThis.cancelAnimationFrame = () => { frame = undefined }
  t.after(() => {
    scope.stop()
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  const camera = scope.run(() => useBoardCamera(ref(null), {
    coveredBottom: () => controls.value, preview: () => preview.value, content: () => [], onPinch() {},
  }))
  camera.size.value = { width: 390, height: 600 }
  async function draw(boxes) {
    preview.value = boxes
    await nextTick()
    frame?.(performance.now() + cameraFlightMs)
  }
  const first = { x: 1400, y: 30, width: 240, height: 200 }
  const next = { ...first, y: 270 }
  await draw([first])
  const initial = camera.visibleWorld()
  assert.equal(initial.x + initial.width / 2, first.x + first.width / 2)
  assert.equal(initial.y + initial.height / 2, first.y + first.height / 2)
  await draw([first, next])
  controls.value = 200
  await nextTick()
  const visible = camera.visibleWorld()
  assert.ok(visible.y <= first.y + 0.001 && visible.y + visible.height >= next.y + next.height - 0.001)
  camera.zoomBy(2)
  const manual = camera.visibleWorld()
  const restore = camera.readConversation()
  const movement = camera.manual.value
  camera.showBox({ x: -1100, y: 1200, width: 1000, height: 200 }, false)
  assert.equal(camera.manual.value, movement)
  camera.panBy(0, -200)
  assert.notEqual(camera.manual.value, movement)
  assert.notDeepEqual(camera.visibleWorld(), manual)
  assert.deepEqual(camera.workView(), manual)
  restore()
  assert.deepEqual(camera.visibleWorld(), manual)
  await draw([first, next, { ...next, y: 800 }])
  assert.deepEqual(camera.visibleWorld(), manual)
  assert.equal(camera.undoPreview(), false)
  await draw([])
  await draw([first])
  assert.equal(camera.visibleWorld().y + camera.visibleWorld().height / 2, first.y + first.height / 2)
  assert.equal(camera.undoPreview(), true)
  assert.deepEqual(camera.visibleWorld(), manual)
  // Keep removes the preview. Explicit Back still has the same starting view, even after a pan.
  await draw([])
  await draw([next])
  await draw([])
  camera.zoomBy(2)
  assert.equal(camera.undoPreview(), false)
  assert.equal(camera.undoPreview(true), true)
  assert.deepEqual(camera.visibleWorld(), manual)
  assert.equal(camera.undoPreview(true), false)
})
