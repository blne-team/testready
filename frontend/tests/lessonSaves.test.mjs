import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'
import { lessonSchemaVersion, requestBodyLimits } from '@testready/shared'

/**
 * A lesson file saved in as many saves as its pages take (`lessonSaves`): each save within the lesson body limit with its
 * order of the pages saved so far, the last ordering them all; a page no save carries is named.
 */
const load = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } } })).module
const { lessonSaves, LessonPageTooLarge } = await load('/src/features/learning/authoring/lessonSaves.ts')

const page = (id, words) => ({
  id, regions: [{ id: `${id}-r`, kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
  objects: [{ id: `${id}-t`, kind: 'text', region: `${id}-r`, text: words }], steps: [{ id: `${id}-s`, say: 'Read.', ops: [{ op: 'add', id: `${id}-t` }] }],
})

test('a lesson\'s pages are saved in order, each save within the limit and ordering every page saved so far', () => {
  const pages = Array.from({ length: 40 }, (_, index) => page(`page${index}`, 'word '.repeat(600)))
  const saves = lessonSaves({ version: lessonSchemaVersion, lang: 'en', pages })
  assert.ok(saves.length > 1)
  let saved = 0
  for (const save of saves) {
    assert.ok(new TextEncoder().encode(JSON.stringify({ ...save, revision: Number.MAX_SAFE_INTEGER })).length <= requestBodyLimits.lesson)
    saved += save.pages.length
    assert.deepEqual(save.order, pages.slice(0, saved).map(entry => entry.id))
  }
  assert.deepEqual(saves.flatMap(save => save.pages), pages)
})

test('a page larger than one save is named', () => {
  const huge = page('huge', 'word '.repeat(requestBodyLimits.lesson / 4))
  assert.throws(() => lessonSaves({ version: lessonSchemaVersion, lang: 'en', pages: [huge] }), error => error instanceof LessonPageTooLarge && error.page === 'huge')
})
