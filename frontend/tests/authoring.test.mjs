import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

const load = async file => (await runnerImport(`/src/features/learning/authoring/${file}`, {
  configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } },
})).module
const { movedTo, spotOf } = await load('syllabus/syllabus.ts')
const { changedParts, chosenWith } = await load('learning/publishing.ts')

const module = (id, position, state = 'published') => ({ id, title: id, position, revision: 1, state, changed: null })
const lecture = (id, moduleId, position, state = 'published', pages = 3) => ({ ...module(id, position, state), moduleId, pages })
const syllabus = { modules: [module('b', 2), module('a', 1)], lectures: [lecture('a2', 'a', 2), lecture('a1', 'a', 1), lecture('b1', 'b', 1)] }
const said = order => order.modules.map(({ id, lectures }) => [id, ...lectures.map(({ id }) => id)].join(' '))

test('a part moves among its own or to another module, and back to where it was', () => {
  assert.deepEqual(said(movedTo(syllabus, 'a1', { module: 'a', index: 1 })), ['a a2 a1', 'b b1'])
  assert.deepEqual(said(movedTo(syllabus, 'b', { index: 0 })), ['b b1', 'a a1 a2'])
  const before = spotOf(syllabus, 'a1')
  const order = movedTo(syllabus, 'a1', { module: 'b', index: 1 })
  assert.deepEqual(said(order), ['a a2', 'b b1 a1'])
  const moved = { modules: syllabus.modules, lectures: order.modules.flatMap(({ id, lectures }) => lectures.map((entry, index) => lecture(entry.id, id, index + 1))) }
  assert.deepEqual(said(movedTo(moved, 'a1', before)), ['a a1 a2', 'b b1'])
})

test('a part that is gone, or whose module is, does not move', () => {
  assert.equal(movedTo(syllabus, 'gone', { index: 0 }), undefined)
  assert.equal(movedTo(syllabus, 'a1', { module: 'gone', index: 0 }), undefined)
})

const learning = state => ({ learning: { ...module('path', 0, state) }, guide: null })
const keys = parts => parts.map(({ key }) => key)

test('what changed is listed in the order of the syllabus, and a lecture without a lesson is not ready', () => {
  const parts = changedParts({ ...learning('changed'), guide: { instructions: 'Ask first', revision: 2, state: 'draft', changed: null }, modules: [module('b', 2, 'draft'), module('a', 1)],
    lectures: [lecture('b1', 'b', 1, 'draft', 0), lecture('a2', 'a', 2, 'changed'), lecture('a1', 'a', 1)] })
  assert.deepEqual(keys(parts), ['learning:path', 'guide:path', 'lecture:a2', 'module:b', 'lecture:b1'])
  assert.deepEqual(parts.filter(({ ready }) => !ready).map(({ key }) => key), ['lecture:b1'])
  // Learners reach what is published already, though it has changes of its own.
  assert.deepEqual(parts.at(-1).needs, ['module:b'])
})

test('choosing a lecture takes in what learners reach it through, and leaving that out leaves the lecture out', () => {
  const parts = changedParts({ ...learning('draft'), modules: [module('a', 1, 'draft')], lectures: [lecture('a1', 'a', 1, 'draft'), lecture('a2', 'a', 2, 'draft')] })
  const [path, shelf, first] = parts
  const chosen = chosenWith(parts, new Set(), first, true)
  assert.deepEqual([...chosen].sort(), ['learning:path', 'lecture:a1', 'module:a'])
  assert.deepEqual([...chosenWith(parts, chosen, shelf, false)], ['learning:path'])
  assert.deepEqual([...chosenWith(parts, chosen, path, false)], [])
})
