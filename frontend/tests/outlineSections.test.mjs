import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'
import { materialLimits, materialSectionLimits } from '@testready/shared'

/** How the browser splits a structured document into a material's sections (`src/ui/documents/outlineSections.ts`). */
const { fittedDraftSections, fittedSections, outlineSections } = (await runnerImport('/src/ui/documents/outlineSections.ts', { configFile: false, root: `${import.meta.dirname}/..` })).module

test('a document is split into sections at its headings, each named by its heading path', () => {
  const blocks = [
    { text: 'Before any heading.' },
    { heading: 'Chapter 1', level: 1 },
    { heading: 'Rules', level: 2 },
    { text: 'Rule text.' },
    { heading: 'Examples', level: 2 },
    { text: 'Example one.' },
    { text: 'Example two.' },
    { heading: 'Chapter 2', level: 1 },
    { text: 'Second chapter.' },
  ]
  assert.deepEqual(outlineSections(blocks), [
    { locator: '', text: 'Before any heading.', format: 'markdown' },
    { locator: 'Chapter 1 › Rules', text: 'Rule text.', format: 'markdown' },
    { locator: 'Chapter 1 › Examples', text: 'Example one.\n\nExample two.', format: 'markdown' },
    { locator: 'Chapter 2', text: 'Second chapter.', format: 'markdown' },
  ])
})

test('a flat-headed document keeps every heading as its own section, however many', () => {
  const blocks = Array.from({ length: 500 }, (_, index) => [{ heading: `Heading ${index + 1}`, level: 2 }, { text: `Text ${index + 1}.` }]).flat()
  const sections = outlineSections(blocks)
  assert.equal(sections.length, 500)
  assert.deepEqual(sections[499], { locator: 'Heading 500', text: 'Text 500.', format: 'markdown' })
})

test('a long heading path names a section by its last heading, cut between words when even that passes the limit', () => {
  const long = 'x'.repeat(materialLimits.locator)
  const [section] = outlineSections([{ heading: 'Top', level: 1 }, { heading: long, level: 2 }, { text: 'Body.' }])
  assert.equal(section.locator, long)
  // A heading of words past the limit keeps the words that fit and says it goes on, so the import saves.
  const words = 'word '.repeat(materialLimits.locator).trim()
  const [cut] = outlineSections([{ heading: words, level: 1 }, { text: 'Body.' }])
  assert.ok(cut.locator.length <= materialLimits.locator)
  assert.match(cut.locator, /^(word )*word…$/)
  // One word longer than a locator is cut where the room ends.
  const [unbroken] = outlineSections([{ heading: `${long}y`, level: 1 }, { text: 'Body.' }])
  assert.equal(unbroken.locator, `${'x'.repeat(materialLimits.locator - 1)}…`)
})

test('a section longer than a batch is split at paragraph ends into parts that keep its place and every word', () => {
  const paragraph = 'word '.repeat(999).trim()
  const text = Array.from({ length: Math.ceil(materialSectionLimits.batchChars * 3 / paragraph.length) }, () => paragraph).join('\n\n')
  const parts = fittedSections([{ locator: 'Chapter 1', text, format: 'plain', page: 4 }])
  assert.ok(parts.length >= 3)
  for (const part of parts) {
    assert.ok(part.text.length <= materialSectionLimits.batchChars)
    assert.equal(part.locator, 'Chapter 1')
    assert.equal(part.page, 4)
    assert.equal(part.format, 'plain')
  }
  assert.equal(parts.map(part => part.text).join('\n\n'), text)
  // A text with no spaces at all is cut at the batch's length.
  const unbroken = fittedSections([{ locator: '', text: 'x'.repeat(materialSectionLimits.batchChars + 5) }])
  assert.deepEqual(unbroken.map(part => part.text.length), [materialSectionLimits.batchChars, 5])
})

test('a long edit keeps existing section ids and gives each continuation its own id', () => {
  const text = '字'.repeat(materialSectionLimits.batchChars - 1) + '🌍'.repeat(materialSectionLimits.batchChars)
  const first = { id: 'original', locator: 'Chapter', format: 'markdown', page: 4, text }
  const next = { ...first, id: 'next', text: 'Next section.' }
  const parts = fittedDraftSections([first, next])
  assert.equal(parts[0].id, first.id)
  assert.deepEqual(parts.at(-1), next)
  assert.equal(new Set(parts.map(part => part.id)).size, parts.length)
  assert.equal(parts.slice(0, -1).map(part => part.text).join(''), text)
  for (const part of parts.slice(0, -1)) {
    assert.ok(part.text.isWellFormed() && part.text.length <= materialSectionLimits.batchChars)
    assert.deepEqual({ ...part, text, id: first.id }, first)
  }
  assert.deepEqual(fittedDraftSections(parts), parts)
})
