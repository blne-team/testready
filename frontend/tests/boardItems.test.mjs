import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { runnerImport } from 'vite'
import { boardComponents, boardObject, newId } from '@testready/shared'

/**
 * The board in the browser: which layer draws each kind, a pen stroke as the items it takes (`board/useBoardGestures.ts`),
 * and what the camera follows (`board/useBoardCamera.ts`).
 */
const load = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } } })).module
const { strokesOf } = await load('/src/features/learning/board/useBoardGestures.ts')
const { boardLayout, isObjectItem, cameraFlightMs } = await load('/src/features/learning/board/board-map.ts')

const note = (text = 'A note') => ({ id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text, color: 'yellow' })

test('the board and transcript route interactive viewers separately and preserve fixed aspect ratios', () => {
  for (const member of boardObject('board').options) {
    const kind = member.shape.kind.value
    assert.equal(isObjectItem({ kind }), !['document', 'lesson'].includes(kind), kind)
    assert.equal(boardComponents[kind].board.resize === 'proportional', ['image', 'document', 'lesson'].includes(kind), kind)
  }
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
