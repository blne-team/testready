import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

/**
 * The picture of selected items the tutor receives (`boardSnapshot`): each item on the board it is drawn on, as the
 * learner sees it, so a lesson page's chalk, light on the dark chalkboard, does not vanish on white.
 */
const load = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } } })).module

/** A canvas that records what is painted on it. */
function recordingCanvas(painted) {
  const context = {
    fillStyle: '',
    fillRect(x, y, width, height) { painted.push({ fill: this.fillStyle, x, y, width, height }) },
    drawImage(image, x, y) { painted.push({ image: image.name, x, y }) },
  }
  return { width: 0, height: 0, getContext: () => context, toDataURL: () => 'data:image/jpeg;base64,AAAA' }
}

test('each item is painted on its own board: a lesson page\'s on the chalkboard, the learner\'s on paper', async () => {
  const painted = []
  globalThis.document = { createElement: () => recordingCanvas(painted) }
  const boards = new Map()
  globalThis.getComputedStyle = element => ({ getPropertyValue: name => name === '--board' ? boards.get(element) : '' })
  const view = (name, board) => {
    const element = { querySelector: selector => selector === 'img' ? { name, complete: true, naturalWidth: 10 } : null }
    boards.set(element, board)
    return element
  }
  const elements = { chalk: view('chalk', '#1f2c28'), paper: view('paper', '#ffffff') }
  const layer = { querySelector: selector => elements[/data-item-id="(\w+)"/.exec(selector)[1]] ?? null }
  const { boardSnapshot } = await load('/src/features/learning/board/boardSnapshot.ts')
  const item = (id, x) => ({ id, kind: 'image', box: { x, y: 0, width: 100, height: 50 } })
  const picture = await boardSnapshot(layer, [item('chalk', 0), item('paper', 200)])
  assert.equal(picture, 'data:image/jpeg;base64,AAAA')
  const fills = painted.filter(step => step.fill)
  // The space between them takes the first item's board; each item's box its own, under its picture.
  assert.equal(fills[0].fill, '#1f2c28')
  assert.deepEqual(fills.slice(1).map(step => step.fill), ['#1f2c28', '#ffffff'])
  assert.deepEqual(painted.filter(step => step.image).map(step => step.image), ['chalk', 'paper'])
  assert.ok(painted.indexOf(fills[2]) < painted.findIndex(step => step.image === 'paper'))
})
