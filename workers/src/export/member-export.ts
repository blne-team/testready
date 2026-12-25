import { Hono } from 'hono'
import { pageLimits, type MemberExportPage, type MemberExportRecord } from '@testready/shared'
import { me, ScopedRepository } from '../access/repository'
import { organizationRoute } from '../access/routes'
import { recordsOf } from '../access/accounts/sessions'
import { readable } from '../assistant/conversations/conversations'
import { attemptItems, attemptOver, itemAnswers, verdictsShown } from '../catalog/questions/attempts'
import { badRequest, bytePage, type App } from '../platform/web/http'
import { onLessonPage } from '../platform/storage/lesson-pages'
import { sortCursor, sortCursorOf } from '../platform/web/request'

/** A column that orders a kind's records, with a value that sorts before every value it holds. */
interface ExportKey {
  column: string
  first: '' | -1
}
/** A text key, such as an id. */
const text = (column: string): ExportKey => ({ column, first: '' })
/** A count that starts at 0, such as a turn's index. */
const counter = (column: string): ExportKey => ({ column, first: -1 })

/** One kind of exported record: the columns that order its records and resume after the last one exported, its rows and its JSON. */
interface ExportKind {
  keys: ExportKey[]
  /** What follows `FROM`, up to a `WHERE` whose conditions more can follow: rows of the organization ?1 that are the member's (`me`). */
  from: string
  data: string
}

/** Begins a statement with the member whose records these are as `me`, also while they are suspended. */
const withOwner = `WITH acting AS (SELECT ${recordsOf} AS id)`
const mine = (table: string, alias: string, column = 'member_id') => `${table} ${alias} WHERE ${alias}.organization_id = ?1 AND ${alias}.${column} = ${me}`
/** Learning `g` is the member's own. */
const ownLearning = `learnings g ON g.organization_id = ?1 AND g.owner_id = ${me}`
const boolean = (condition: string) => `json(CASE WHEN ${condition} THEN 'true' ELSE 'false' END)`
/** What an attempt or one of its items is from: a release of a practice set, or a lecture's lesson at a revision. */
const release = (row: string) => `json(CASE WHEN ${row}.practice_set_id IS NOT NULL THEN json_object('setId', ${row}.practice_set_id, 'version', ${row}.version) END)`

/**
 * Every kind of a member's records, in the order of the export and of `MemberExportRecord`. Learnings of their own are
 * exported whole, as their drafts with their syllabus, lessons and teaching guide; of a course's learnings, only what the
 * member did there.
 */
const kinds = {
  learning: {
    keys: [text('g.id')], from: `learnings g LEFT JOIN learning_guides guide ON guide.organization_id = ?1 AND guide.learning_id = g.id WHERE g.organization_id = ?1 AND g.owner_id = ${me}`,
    data: `json_object('kind', 'learning', 'id', g.id, 'collectionId', g.collection_id, 'title', json_extract(g.draft, '$.title'),
      'description', json_extract(g.draft, '$.description'), 'references', json(json_extract(g.draft, '$.references')), 'guide', guide.instructions)`,
  },
  module: {
    keys: [text('m.id')], from: `learning_modules m JOIN ${ownLearning} AND g.id = m.learning_id WHERE m.organization_id = ?1`,
    data: `json_object('kind', 'module', 'id', m.id, 'learningId', m.learning_id, 'title', json_extract(m.draft, '$.title'),
      'position', json_extract(m.draft, '$.position'), 'description', json_extract(m.draft, '$.description'))`,
  },
  lecture: {
    keys: [text('l.id')], from: `learning_lectures l JOIN ${ownLearning} AND g.id = l.learning_id WHERE l.organization_id = ?1`,
    data: `json_object('kind', 'lecture', 'id', l.id, 'learningId', l.learning_id, 'moduleId', l.module_id,
      'title', json_extract(l.draft, '$.title'), 'position', json_extract(l.draft, '$.position'),
      'objectives', json_extract(l.draft, '$.objectives'), 'references', json(json_extract(l.draft, '$.references')),
      'practice', json(json_extract(l.draft, '$.practice')), 'lesson', json(json_extract(l.draft, '$.lesson')))`,
  },
  // A lesson's pages one record each, so a lesson of any size pages like the rest of the export.
  lessonPage: {
    keys: [text('l.id'), counter('page.position')],
    from: `learning_lectures l JOIN ${ownLearning} AND g.id = l.learning_id JOIN lecture_pages page ON ${onLessonPage('page', 'l.id', 'draft')} WHERE l.organization_id = ?1`,
    data: `json_object('kind', 'lessonPage', 'lectureId', l.id, 'position', page.position, 'page', json(page.page))`,
  },
  material: {
    keys: [text('m.id')], from: `${mine('materials', 'm', 'owner_id')} AND m.publication IS NOT NULL`,
    data: `json_object('kind', 'material', 'id', m.id, 'learningId', m.learning_id, 'title', json_extract(m.publication, '$.title'),
      'file', json(json_extract(m.publication, '$.file')))`,
  },
  // A material's sections one record each, so a material of any length pages like the rest of the export.
  materialSection: {
    keys: [text('m.id'), counter('section.position')],
    from: `materials m JOIN material_sections section ON section.organization_id = ?1 AND section.material_id = m.id AND section.revision = m.published_revision WHERE m.organization_id = ?1 AND m.owner_id = ${me}`,
    data: `json_object('kind', 'materialSection', 'materialId', m.id, 'position', section.position, 'section', json_object('id', section.id,
      'locator', section.locator, 'text', section.text, 'format', section.format, 'page', section.page, 'start', section.start))`,
  },
  progress: {
    keys: [text('p.lecture_id')], from: mine('lecture_progress', 'p'),
    data: `json_object('kind', 'progress', 'lectureId', p.lecture_id, 'revision', p.revision, 'completed', ${boolean('p.completed')}, 'step', p.step)`,
  },
  attempt: {
    keys: [text('a.id')], from: mine('attempts', 'a'),
    data: `json_object('kind', 'attempt', 'id', a.id, 'source', a.kind, 'mode', a.mode, 'set', ${release('a')}, 'learningId', a.learning_id, 'examId', a.exam_id,
      'lesson', json(CASE WHEN a.lesson_lecture_id IS NOT NULL THEN json_object('lectureId', a.lesson_lecture_id, 'revision', a.lesson_revision) END),
      'title', a.title, 'questionCount', a.question_count, 'status', CASE WHEN ${attemptOver('a')} THEN 'completed' ELSE 'in_progress' END, 'position', a.position, 'updatedAt', a.updated_at)`,
  },
  // Every answer with the question it is to; an exam's verdicts wait until it is over, and no key goes with an answer.
  answer: {
    keys: [text('a.id'), counter('x.submission_order')],
    from: `attempts a JOIN ${attemptItems()} JOIN ${itemAnswers()} WHERE a.organization_id = ?1 AND a.member_id = ${me}`,
    data: `json_object('kind', 'answer', 'attemptId', a.id, 'position', x.position, 'questionId', i.question_id, 'set', ${release('i')},
      'lesson', json(CASE WHEN i.lecture_id IS NOT NULL THEN json_object('lectureId', i.lecture_id, 'revision', i.lecture_revision) END),
      'response', json(x.response), 'correct', json(CASE WHEN NOT ${verdictsShown('a')} THEN 'null' WHEN x.correct THEN 'true' ELSE 'false' END), 'answeredAt', x.answered_at)`,
  },
  conversation: {
    keys: [text('c.id')], from: mine('conversations', 'c'),
    data: `json_object('kind', 'conversation', 'id', c.id, 'title', c.title, 'updatedAt', c.updated_at)`,
  },
  turn: {
    keys: [text('c.id'), counter('t.turn_index')], from: `conversations c JOIN conversation_turns t ON t.organization_id = ?1 AND t.conversation_id = c.id WHERE c.organization_id = ?1 AND c.member_id = ${me}`,
    data: `json_object('kind', 'turn', 'conversationId', c.id, 'index', t.turn_index, 'place', json(t.place), 'question', t.question, 'about', t.about, 'picture', t.picture_id, 'reply', CASE WHEN ${readable} THEN t.reply END)`,
  },
  lectureFeedback: {
    keys: [text('f.id')], from: mine('lecture_feedback', 'f'),
    data: `json_object('kind', 'lectureFeedback', 'id', f.id, 'lectureId', f.lecture_id, 'createdAt', f.created_at,
      'feedback', json_object('kind', f.kind, 'message', f.message, 'revision', f.revision, 'page', f.page, 'step', f.step))`,
  },
} satisfies Record<MemberExportRecord['kind'], ExportKind>

type KindName = keyof typeof kinds
const names = Object.keys(kinds) as KindName[]
type Position = (string | number)[]

/** Where a page starts: after the record `after` of `kind`, or at the first record of the first kind. */
interface ExportCursor {
  kind: KindName
  after: Position
}

/** Before the first record of a kind. */
const start = (kind: KindName): Position => kinds[kind].keys.map(key => key.first)

/** Reads the kind and keys of the last record a page returned. */
function readCursor(value: string | undefined): ExportCursor {
  const parts = sortCursor(value)
  if (!parts) return { kind: names[0]!, after: start(names[0]!) }
  const [kind, ...after] = parts
  if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) return badRequest()
  const expected = start(kind as KindName)
  if (after.length !== expected.length || after.some((key, index) =>
    typeof key !== typeof expected[index] || (typeof key === 'number' && (!Number.isSafeInteger(key) || key < 0)))) return badRequest()
  return { kind: kind as KindName, after }
}

/** A member's own data in the organization, whole (`GET …/export`). */
class MemberExport extends ScopedRepository {
  /**
   * The records after `cursor`, each kind in key order: at most `pageLimits.exportRecords` within
   * `pageLimits.exportBytes`, with room for one oversized first record.
   */
  async page(cursor: ExportCursor): Promise<MemberExportPage> {
    const { exportRecords, exportBytes } = pageLimits
    type ExportRow = { data: string | null; size: number } & Record<`key${number}`, string | number>
    const records: MemberExportRecord[] = []
    let last: string | null = null
    let remainingBytes = exportBytes as number
    for (const kind of names.slice(names.indexOf(cursor.kind))) {
      const { from, data, keys: keyFields } = kinds[kind]
      const keys = keyFields.map(key => key.column)
      const aliases = keys.map((_, index) => `key${index}`)
      const order = aliases.join(', ')
      const after = kind === cursor.kind ? cursor.after : start(kind)
      const count = exportRecords - records.length
      const candidates = `SELECT ${keys.map((key, index) => `${key} AS ${aliases[index]}`).join(', ')}, ${data} AS data
        FROM ${from} AND (${keys.join(', ')}) > (${keys.map((_, index) => `?${index + 3}`).join(', ')}) ORDER BY ${order}`
      const bounded = bytePage(`SELECT *, length(CAST(data AS BLOB)) AS size FROM candidates ORDER BY ${order}`, order, { count, bytes: Math.max(1, remainingBytes) })
      const { results } = await this.prepare(`${withOwner}, candidates AS (${candidates} LIMIT ${count + 1})
        SELECT ${order}, size, CASE WHEN ROW_NUMBER() OVER (ORDER BY ${order}) <= ${count}
          AND (${records.length === 0 ? 'page_start = 0 OR' : ''} page_start + size <= ${remainingBytes}) THEN data END AS data FROM (${bounded}) ORDER BY ${order}`, ...after).all<ExportRow>()
      for (const row of results) {
        if (row.data === null) return { records, nextCursor: last }
        records.push(JSON.parse(row.data) as MemberExportRecord)
        remainingBytes -= row.size
        last = sortCursorOf(kind, ...keyFields.map((_, index) => row[`key${index}`]))
      }
    }
    return { records, nextCursor: null }
  }
}

export const exportRoutes = new Hono<App>()
organizationRoute(exportRoutes)('GET', '/export', 'records', 'organization', async c => c.json(await new MemberExport(c.get('scope')).page(readCursor(c.req.query('cursor')))))
