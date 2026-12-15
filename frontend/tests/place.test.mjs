import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

/**
 * One place, whatever conversation of it is open (`src/app/place.ts`): the router keeps the scroll position, Learning
 * keeps the page and its tutor, and a board is not left while a conversation opens or closes.
 */
const { placeKey, samePlace } = (await runnerImport('/src/app/place.ts', { configFile: false, root: `${import.meta.dirname}/..` })).module

const learning = { path: '/learning/:learningId', components: { default: {} } }
const lecture = { path: 'lectures/:lectureId', components: { default: {} } }
const board = { path: 'boards/:boardId', components: { default: {} } }
// A place's addresses with and without a conversation render nothing of their own.
const bare = { path: '', components: {} }
const chat = { path: 'chats/:chatId', components: {} }
const at = (matched, params) => ({ matched, params })
const learningId = 'l1'

test('a lecture with and without an open conversation is one place', () => {
  const plain = at([learning, lecture, bare], { learningId, lectureId: 'a' })
  const talking = at([learning, lecture, chat], { learningId, lectureId: 'a', chatId: 'c1' })
  const other = at([learning, lecture, chat], { learningId, lectureId: 'a', chatId: 'c2' })
  assert.equal(samePlace(plain, talking), true)
  assert.equal(samePlace(talking, other), true)
  assert.equal(placeKey(plain), placeKey(other))
})

test('another lecture, or a board, is another place', () => {
  const first = at([learning, lecture, bare], { learningId, lectureId: 'a' })
  assert.equal(samePlace(first, at([learning, lecture, bare], { learningId, lectureId: 'b' })), false)
  assert.equal(samePlace(first, at([learning, board, bare], { learningId, boardId: 'a' })), false)
})
