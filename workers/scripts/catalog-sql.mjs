import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { d1Limits, item, itemView, lessonDocument, materialDraftInput, materialSectionBatch, sectionBatches, splitLesson } from '@testready/shared'
import { learningPack, packReleases } from './catalog/learning-pack.ts'
import { materialPassages, questionTerms, releasedTerms, searchTerms } from '../src/catalog/material-text.ts'

/**
 * Prints the SQL that loads the course pack in `dir` (see `catalog/learning-pack.ts`) into a fresh D1 schema, for local
 * development and tests; a deployment loads none.
 */
const courseFlag = process.argv.indexOf('--course')
const courseDir = courseFlag >= 0 ? process.argv[courseFlag + 1] : undefined
if (!courseDir || courseDir.startsWith('--')) {
  console.error('usage: catalog-sql.mjs --course <dir>')
  process.exit(2)
}

/** A SQL string literal on one line, so each statement stays on its own line: line breaks become `char(10)`. */
const quote = (value) => `'${value.replaceAll("'", "''").replaceAll('\n', "' || char(10) || '")}'`
const json = (value) => quote(JSON.stringify(value))
const sql = (statement) => console.log(statement)

/**
 * A published practice set: its draft, which staff edit, one question row per statement, and the release it published
 * from those rows, with each question's view for learners and its whole item as the answer key, as publishing copies them.
 * Items are read as an import reads them.
 */
function practiceSet(collection, slug, version, title, packQuestions) {
  const key = `${quote(slug)}, ${version}`
  const release = `(SELECT id FROM catalog_releases WHERE (slug, version) = (${key}))`
  sql(`INSERT INTO practice_set_drafts (id, collection_id, title, revision, published_revision) VALUES (${quote(slug)}, ${collection}, ${quote(title)}, 0, 0);`)
  for (const [position, { id, item: written }] of packQuestions.entries()) {
    const parsed = item.parse(written)
    const view = itemView(parsed)
    sql(`INSERT INTO practice_set_questions (practice_set_id, id, position, item, view, terms) VALUES (${quote(slug)}, ${quote(id)}, ${position}, ${json(parsed)}, ${json(view)}, ${quote(questionTerms(view))});`)
  }
  sql(`INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (${collection}, ${key}, ${quote(title)});`)
  const rows = `FROM practice_set_questions q WHERE q.practice_set_id = ${quote(slug)}`
  sql(`INSERT INTO catalog_questions (release_id, id, position, item, terms) SELECT ${release}, q.id, q.position, q.view, ${releasedTerms(quote(searchTerms(title)), 'q.terms')} ${rows};`)
  sql(`INSERT INTO catalog_answer_keys (release_id, question_id, item) SELECT ${release}, q.id, q.item ${rows};`)
}

/** The most bytes of a SQL string literal one statement carries: half of D1's statement, the rest left for the statement. */
const literalBytes = d1Limits.statementBytes / 2

/** `text` in pieces whose SQL literals (`quote`) each fit `literalBytes`, never cutting a surrogate pair. */
function literalPieces(text) {
  if (Buffer.byteLength(quote(text)) <= literalBytes) return [text]
  let half = Math.floor(text.length / 2)
  if (/[\uD800-\uDBFF]/.test(text[half - 1])) half--
  return [...literalPieces(text.slice(0, half)), ...literalPieces(text.slice(half))]
}

/**
 * A published collection material: its details, its sections as rows of revision `packReleases.materialRevision` (a long
 * text written a piece per statement) and its searchable passages. The pack is checked as the routes check a save, with
 * the shared schemas: its details, then its sections batch by batch.
 */
function collectionMaterial(collectionId, id, { sections, ...details }) {
  materialDraftInput.parse({ ...details, collectionId, revision: null })
  const batches = sectionBatches(sections)
  let from = 0
  for (const [index, batch] of batches.entries()) {
    materialSectionBatch.parse({ save: id, from, sections: batch, last: index === batches.length - 1 })
    from += batch.length
  }
  const revision = packReleases.materialRevision
  const material = quote(id)
  sql(`INSERT INTO materials (id, collection_id, draft, revision, published_revision, publication) VALUES (${material}, ${quote(collectionId)}, ${json(details)}, ${revision}, ${revision}, ${json(details)});`)
  for (const [position, section] of sections.entries()) {
    const [first, ...rest] = literalPieces(section.text)
    sql(`INSERT INTO material_sections (material_id, revision, position, id, locator, text, format, page, start) VALUES (${material}, ${revision}, ${position}, ${quote(section.id)}, ${quote(section.locator)}, ${quote(first)}, ${quote(section.format)}, ${section.page ?? 'NULL'}, ${section.start ?? 'NULL'});`)
    for (const piece of rest) sql(`UPDATE material_sections SET text = text || ${quote(piece)} WHERE material_id = ${material} AND revision = ${revision} AND position = ${position};`)
  }
  for (const [position, passage] of materialPassages(sections).entries()) {
    const fields = [passage.sectionId, passage.locator, passage.body, searchTerms(details.title, details.edition), passage.words].map(quote).join(', ')
    sql(`INSERT INTO material_passages (material_id, revision, position, section_id, locator, body, heading, words) VALUES (${material}, ${revision}, ${position}, ${fields});`)
  }
}

/**
 * A stored row of `table` as `export-learning.mjs` wrote it, whose `jsonColumns` hold JSON. A lecture's draft and
 * publication each hold its whole lesson, checked as a lesson file is (`lessonDocument`): the row keeps the lesson's header,
 * and its pages are rows of `lecture_pages` in that copy, one statement each.
 */
function storedRow(table, jsonColumns, row) {
  const lessons = {}
  const value = (column) => {
    const field = row[column]
    if (field === null) return 'NULL'
    if (typeof field === 'number') return String(field)
    if (!jsonColumns.includes(column)) return quote(field)
    if (!field.lesson) return json(field)
    // The pack's lesson is checked as a lesson file is, and stored as the site stored it.
    lessonDocument.parse(field.lesson)
    const { header, pages } = splitLesson(field.lesson)
    lessons[column] = pages
    return json({ ...field, lesson: header })
  }
  const columns = Object.keys(row)
  sql(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(value).join(', ')});`)
  for (const [copy, pages] of Object.entries(lessons)) {
    for (const [position, page] of pages.entries()) {
      sql(`INSERT INTO lecture_pages (lecture_id, copy, id, position, page) VALUES (${quote(row.id)}, ${quote(copy)}, ${quote(page.id)}, ${position}, ${json(page)});`)
    }
  }
}

/** A published row whose draft and publication are the same snapshot. */
const published = (table, columns, values, snapshot) =>
  sql(`INSERT INTO ${table} (${columns.join(', ')}, draft, published_revision, publication) VALUES (${values.join(', ')}, ${json(snapshot)}, 0, ${json(snapshot)});`)

/** The course pack in `dir`: its collection, practice sets, materials and exams, then its learning. */
async function coursePack(dir) {
  const { coursePack: pack } = await import(pathToFileURL(resolve(dir, 'index.ts')).href)
  const learning = JSON.parse(await readFile(resolve(dir, 'learning.json'), 'utf8'))
  const collection = quote(pack.collection.id)
  sql(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(pack.collection.title)}, 'signed_in', 0);`)
  for (const set of pack.practiceSets) practiceSet(collection, set.slug, packReleases.setVersion, set.title, set.questions)
  for (const { id, ...material } of pack.materials) collectionMaterial(pack.collection.id, id, { ...material, file: null })
  for (const { id, ...exam } of pack.exams) published('collection_exams', ['id', 'collection_id'], [quote(id), collection], exam)
  for (const { key, table, json: jsonColumns } of learningPack) {
    for (const record of learning[key]) storedRow(table, jsonColumns, record)
  }
}

await coursePack(courseDir)
