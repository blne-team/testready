// Exports a published staff learning from a local site's D1 database into a course pack (see `catalog/learning-pack.ts`),
// which `catalog-sql.mjs --course <dir>` loads for local development: the learning, its tutor guide, modules and lectures
// as the site stored them, with each lecture's lesson whole (its header and its pages), written to `<dir>/learning.json`.
//
//   node workers/scripts/export-learning.mjs <d1 sqlite file> <learning id> <output>
//
// Run it against a site started with `preview-local.mjs --persist <dir>`; the database is the `.sqlite` file under
// `<dir>/d1/miniflare-D1DatabaseObject/` other than `metadata.sqlite`. Narration audio is not exported: a site prepares
// narration with its own speech provider.
import { writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { joinLesson } from '@testready/shared'
import { learningPack, packReleases } from './catalog/learning-pack.ts'

const [database, learningId, output] = process.argv.slice(2)
if (!database || !learningId || !output) {
  console.error('usage: export-learning.mjs <d1 sqlite file> <learning id> <output>')
  process.exit(2)
}
const db = new DatabaseSync(database, { readOnly: true })
/** The rows of pack table `key` that `query` reads, with its JSON columns parsed. */
function rows(key, query, ...values) {
  const { json } = learningPack.find(entry => entry.key === key)
  return db.prepare(query).all(...values).map(({ write_token: _token, ...row }) => Object.fromEntries(Object.entries(row)
    .map(([column, value]) => [column, typeof value === 'string' && json.includes(column) ? JSON.parse(value) : value])))
}

const [learning] = rows('learnings', 'SELECT * FROM learnings WHERE id = ?', learningId)
if (!learning) throw new Error(`No learning ${learningId}`)
if (learning.owner_id !== null) throw new Error('Only a staff learning belongs in the course pack')
const modules = rows('modules', "SELECT * FROM learning_modules WHERE learning_id = ? ORDER BY json_extract(draft, '$.position')", learningId)
/** The pages of lecture `id`'s lesson in `copy`, in order, which the pack holds inside the lesson (see `catalog-sql.mjs`). */
const lessonPages = (id, copy) => db.prepare('SELECT page FROM lecture_pages WHERE lecture_id = ? AND copy = ? ORDER BY position')
  .all(id, copy).map(row => JSON.parse(row.page))
const lectures = rows('lectures', `SELECT l.* FROM learning_lectures l JOIN learning_modules m ON m.id = l.module_id
  WHERE l.learning_id = ? ORDER BY json_extract(m.draft, '$.position'), json_extract(l.draft, '$.position')`, learningId)
  .map(lecture => Object.fromEntries(Object.entries(lecture).map(([column, value]) => [column,
    (column === 'draft' || column === 'publication') && value?.lesson ? { ...value, lesson: joinLesson(value.lesson, lessonPages(lecture.id, column)) } : value])))
const guides = rows('guides', 'SELECT * FROM learning_guides WHERE learning_id = ?', learningId)

const unpublished = [learning, ...guides, ...modules, ...lectures].filter(row => row.published_revision !== row.revision)
if (unpublished.length) throw new Error(`Publish every change first: ${unpublished.length} record(s) have unpublished edits`)
/**
 * What a pack cannot carry, anywhere in a record: a stored image, which stays on the site that stored it;
 * and a material or practice set cited at another revision or version than the pack publishes it at.
 */
function unportable(value, found = []) {
  if (Array.isArray(value)) value.forEach(entry => unportable(entry, found))
  else if (value && typeof value === 'object') {
    if (value.kind === 'image') found.push(`a stored image (${value.id})`)
    if (typeof value.materialId === 'string' && value.revision !== packReleases.materialRevision) {
      found.push(`material ${value.materialId} at revision ${value.revision}`)
    }
    if (typeof value.slug === 'string' && value.version !== packReleases.setVersion) found.push(`practice set ${value.slug} version ${value.version}`)
    Object.values(value).forEach(entry => unportable(entry, found))
  }
  return found
}
const problems = [learning, ...guides, ...modules, ...lectures].flatMap(row => ['draft', 'publication'].flatMap(column => {
  const snapshot = row[column]
  return unportable(snapshot).map(problem => `"${row.draft?.title ?? 'tutor guide'}" (${column}): ${problem}`)
}))
if (problems.length) {
  throw new Error(`A course pack holds no stored images, and publishes its materials at revision ${packReleases.materialRevision} and its practice sets as version ${packReleases.setVersion}. Change these, then publish: ${problems.join('; ')}`)
}

await writeFile(output, `${JSON.stringify({ learnings: [learning], guides, modules, lectures }, null, 1)}\n`)
console.log(`${output}: ${modules.length} modules, ${lectures.length} lectures, ${lectures.reduce((sum, row) => sum + (row.publication?.lesson?.pages.reduce((steps, page) => steps + page.steps.length, 0) ?? 0), 0)} lesson steps`)
