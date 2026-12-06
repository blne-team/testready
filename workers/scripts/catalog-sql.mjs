import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { constructionElectrician, electricianQuestions } from './catalog/construction-electrician.ts'
import { learningPack, packReleases } from './catalog/learning-pack.ts'
import { materialPassages } from '../src/catalog/material-text.ts'

/**
 * Prints the SQL that loads a catalog into a fresh D1 schema. By default it is the test fixture: one collection with a
 * four-question practice set. `--course <dir>` prints the course pack in `dir` instead (see `catalog/learning-pack.ts`),
 * for local development and tests; a deployment loads neither.
 */
const courseFlag = process.argv.indexOf('--course')
const courseDir = courseFlag >= 0 ? process.argv[courseFlag + 1] : undefined
if (courseFlag >= 0 && (!courseDir || courseDir.startsWith('--'))) {
  console.error('usage: catalog-sql.mjs [--course <dir>]')
  process.exit(2)
}

/** A SQL string literal on one line, so each statement stays on its own line: line breaks become `char(10)`. */
const quote = (value) => `'${value.replaceAll("'", "''").replaceAll('\n', "' || char(10) || '")}'`
const json = (value) => quote(JSON.stringify(value))
const sql = (statement) => console.log(statement)

/**
 * D1 caps one SQL statement at 100 KB, so a large JSON array is written empty and filled one element per statement.
 * `columns` are the JSON columns of the row `where` names that hold the array at `path`.
 */
function appendEach(table, where, columns, path, elements) {
  for (const element of elements) {
    sql(`UPDATE ${table} SET ${columns.map(column => `${column} = json_insert(${column}, '${path}[#]', json(${json(element)}))`).join(', ')} WHERE ${where};`)
  }
}

/** A published practice set: its draft, which staff edit, and the release it published, with questions and answer keys. */
function practiceSet(collection, slug, version, title, questions) {
  const key = `${quote(slug)}, ${version}`
  const release = `(SELECT id FROM catalog_releases WHERE (slug, version) = (${key}))`
  const [first, ...rest] = questions.map(({ id, type, stem, options, answer, analysis }) => ({ id, type, stem, options, answer, analysis }))
  sql(`INSERT INTO resource_drafts (id, collection_id, title, questions, revision, published_revision) VALUES (${quote(slug)}, ${collection}, ${quote(title)}, ${json([first])}, 0, 0);`)
  appendEach('resource_drafts', `id = ${quote(slug)}`, ['questions'], '$', rest)
  sql(`INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (${collection}, ${key}, ${quote(title)});`)
  for (const [position, question] of questions.entries()) {
    const id = quote(question.id)
    sql(`INSERT INTO catalog_questions (release_id, id, position, question_type, stem, options) VALUES (${release}, ${id}, ${position}, ${quote(question.type)}, ${quote(question.stem)}, ${json(question.options)});`)
    sql(`INSERT INTO catalog_answer_keys VALUES (${release}, ${id}, ${quote(question.answer)}, ${quote(question.analysis)});`)
  }
}

/** A published study material and its searchable passages. */
function studyMaterial(collection, id, material) {
  const shell = { ...material, sections: [] }
  const revision = packReleases.materialRevision
  sql(`INSERT INTO study_materials (id, collection_id, draft, revision, published_revision, publication) VALUES (${quote(id)}, ${collection}, ${json(shell)}, ${revision}, ${revision}, ${json(shell)});`)
  appendEach('study_materials', `id = ${quote(id)}`, ['draft', 'publication'], '$.sections', material.sections)
  for (const [position, passage] of materialPassages(material).entries()) {
    const fields = [passage.sectionId, passage.locator, passage.body, passage.terms].map(quote).join(', ')
    sql(`INSERT INTO study_material_passages (material_id, revision, position, section_id, locator, body, terms) VALUES (${quote(id)}, ${revision}, ${position}, ${fields});`)
  }
}

/**
 * A stored row of `table` as `export-learning.mjs` wrote it, whose `jsonColumns` hold JSON. A lecture's deck is written
 * empty and filled one slide per statement, as other large arrays are.
 */
function storedRow(table, jsonColumns, row) {
  const slides = (column) => row[column]?.deck?.slides ?? []
  const value = (column) => {
    const field = row[column]
    if (field === null) return 'NULL'
    if (typeof field === 'number') return String(field)
    if (jsonColumns.includes(column)) return json(field.deck ? { ...field, deck: { ...field.deck, slides: [] } } : field)
    return quote(field)
  }
  const columns = Object.keys(row)
  sql(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(value).join(', ')});`)
  for (const column of jsonColumns) appendEach(table, `id = ${quote(row.id)}`, [column], '$.deck.slides', slides(column))
}

/** A published row whose draft and publication are the same snapshot. */
const published = (table, columns, values, snapshot) =>
  sql(`INSERT INTO ${table} (${columns.join(', ')}, draft, published_revision, publication) VALUES (${values.join(', ')}, ${json(snapshot)}, 0, ${json(snapshot)});`)

function fixture() {
  const collection = quote('01a23f7f-1d4c-7c00-8a00-000000000001')
  sql(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(constructionElectrician.name)}, 'signed_in', 0);`)
  practiceSet(collection, constructionElectrician.slug, constructionElectrician.version, constructionElectrician.name, electricianQuestions)
}

/** The course pack in `dir`: its collection, practice sets, materials and exams, then its learning. */
async function coursePack(dir) {
  const { coursePack: pack } = await import(pathToFileURL(resolve(dir, 'index.ts')).href)
  const learning = JSON.parse(await readFile(resolve(dir, 'learning.json'), 'utf8'))
  const collection = quote(pack.collection.id)
  sql(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(pack.collection.title)}, 'signed_in', 0);`)
  for (const set of pack.practiceSets) practiceSet(collection, set.slug, packReleases.setVersion, set.title, set.questions)
  for (const { id, ...material } of pack.materials) studyMaterial(collection, id, { ...material, document: null })
  for (const { id, ...exam } of pack.exams) published('collection_exams', ['id', 'collection_id'], [quote(id), collection], exam)
  for (const { key, table, json: jsonColumns } of learningPack) {
    for (const record of learning[key]) storedRow(table, jsonColumns, record)
  }
}

if (courseDir) await coursePack(courseDir)
else fixture()
