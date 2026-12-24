import { Hono } from 'hono'
import { pageLimits, type AccountDataExportPage, type AccountExportRecord } from '@testready/shared'
import { attemptProgress, verdictsShown } from '../catalog/unmoved-attempts'
import { itemShown, itemVisible } from '../learning/board-items'
import { boardRows } from '../learning/boards'
import { liveAccount } from '../platform/access-sql'
import { onLessonPage } from '../platform/lesson-pages'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, bytePage, type App, type RequestContext } from '../platform/http'
import { sortCursor, sortCursorOf } from '../platform/request'
import { sessionDigest } from '../platform/identity'
import { shownTutorReply } from './tutor-conversations'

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
  /** What follows `FROM owned JOIN`, where `owned` is the signed-in account (`owned.id`). */
  from: string
  data: string
}

const ownedLearnings = 'learnings g ON g.owner_id = owned.id'
const progress = attemptProgress('a')

/**
 * Every kind of the account's records, in the order of the export and of `AccountExportRecord`. Learnings the account
 * created are exported whole, as their drafts with their syllabus, lessons and tutor guide; of staff learnings, only what
 * the learner added. A turn's reply is exported as the learner sees it (`shownTutorReply`).
 */
const kinds = {
  learning: {
    keys: [text('g.id')], from: `${ownedLearnings} LEFT JOIN learning_guides guide ON guide.learning_id = g.id`,
    data: `json_object('kind', 'learning', 'id', g.id, 'collectionId', g.collection_id, 'title', json_extract(g.draft, '$.title'),
      'description', json_extract(g.draft, '$.description'), 'references', json(json_extract(g.draft, '$.references')),
      'guide', guide.instructions)`,
  },
  module: {
    keys: [text('m.id')], from: `${ownedLearnings} JOIN learning_modules m ON m.learning_id = g.id`,
    data: `json_object('kind', 'module', 'id', m.id, 'learningId', m.learning_id, 'title', json_extract(m.draft, '$.title'),
      'position', json_extract(m.draft, '$.position'), 'description', json_extract(m.draft, '$.description'))`,
  },
  lecture: {
    keys: [text('l.id')], from: `${ownedLearnings} JOIN learning_lectures l ON l.learning_id = g.id`,
    data: `json_object('kind', 'lecture', 'id', l.id, 'learningId', l.learning_id, 'moduleId', l.module_id,
      'title', json_extract(l.draft, '$.title'), 'position', json_extract(l.draft, '$.position'),
      'objectives', json_extract(l.draft, '$.objectives'), 'references', json(json_extract(l.draft, '$.references')),
      'practice', json(json_extract(l.draft, '$.practice')), 'lesson', json(json_extract(l.draft, '$.lesson')))`,
  },
  // A lesson's pages one record each, so a lesson of any size pages like the rest of the export.
  lessonPage: {
    keys: [text('l.id'), counter('page.position')],
    from: `${ownedLearnings} JOIN learning_lectures l ON l.learning_id = g.id JOIN lecture_pages page ON ${onLessonPage('page', 'l.id', 'draft')}`,
    data: `json_object('kind', 'lessonPage', 'lectureId', l.id, 'position', page.position, 'page', json(page.page))`,
  },
  material: {
    keys: [text('m.id')], from: 'materials m ON m.user_id = owned.id AND m.publication IS NOT NULL',
    data: `json_object('kind', 'material', 'id', m.id, 'learningId', m.learning_id, 'title', json_extract(m.publication, '$.title'),
      'file', json(json_extract(m.publication, '$.file')))`,
  },
  // A material's sections one record each, so a material of any length pages like the rest of the export.
  materialSection: {
    keys: [text('m.id'), counter('section.position')],
    from: 'materials m ON m.user_id = owned.id AND m.publication IS NOT NULL JOIN material_sections section ON section.material_id = m.id AND section.revision = m.published_revision',
    data: `json_object('kind', 'materialSection', 'materialId', m.id, 'position', section.position, 'section', json_object('id', section.id,
      'locator', section.locator, 'text', section.text, 'format', section.format, 'page', section.page, 'start', section.start))`,
  },
  board: {
    keys: [text('b.id')], from: 'learning_boards b ON b.user_id = owned.id',
    data: `json_object('kind', 'board', 'id', b.id, 'learningId', b.learning_id, 'lectureId', b.lecture_id, 'title', b.title, 'goal', b.goal)`,
  },
  // A board's items as the board shows them: kept tutor items whose evidence the learner can no longer read stay hidden.
  boardItem: {
    keys: [text('root.id'), text('bi.id')],
    from: `${boardRows} root ON root.user_id = owned.id JOIN board_items bi ON bi.board_id = root.id AND ${itemVisible}`,
    data: `json_object('kind', 'boardItem', 'boardId', root.id, 'item', json(${itemShown}))`,
  },
  progress: {
    keys: [text('p.lecture_id')], from: 'lecture_progress p ON p.user_id = owned.id',
    data: `json_object('kind', 'progress', 'lectureId', p.lecture_id, 'revision', p.revision,
      'completed', json(CASE WHEN p.completed THEN 'true' ELSE 'false' END), 'step', p.step)`,
  },
  attempt: {
    keys: [text('a.id')],
    from: `attempts a ON a.user_id = owned.id LEFT JOIN catalog_releases r ON r.id = a.release_id
      LEFT JOIN learnings al ON al.id = a.learning_id LEFT JOIN learning_lectures ll ON ll.id = a.lesson_lecture_id`,
    data: `json_object('kind', 'attempt', 'id', a.id, 'mode', a.mode,
      'set', json(CASE WHEN r.id IS NOT NULL THEN json_object('slug', r.slug, 'version', r.version) END), 'learningId', a.learning_id,
      'examId', a.exam_id,
      'lesson', json(CASE WHEN a.lesson_lecture_id IS NOT NULL THEN json_object('lectureId', a.lesson_lecture_id, 'revision', a.lesson_revision) END),
      'title', COALESCE(r.title, a.exam_title, json_extract(al.publication, '$.title'), json_extract(ll.publication, '$.title')),
      'questionCount', ${progress.questionCount}, 'status', ${progress.status},
      'position', a.position, 'revision', a.revision, 'updatedAt', a.updated_at)`,
  },
  // Every graded answer, with the item it answers; an exam's verdicts wait until it is over, and no answer key goes with an answer.
  answer: {
    keys: [text('x.attempt_id'), counter('x.submission_order')],
    from: `attempt_answers x ON x.user_id = owned.id JOIN attempt_items i ON (i.user_id, i.attempt_id, i.position) = (x.user_id, x.attempt_id, x.position)
      JOIN attempts a ON (a.user_id, a.id) = (x.user_id, x.attempt_id) LEFT JOIN catalog_releases r ON r.id = i.release_id`,
    data: `json_object('kind', 'answer', 'attemptId', x.attempt_id, 'position', x.position, 'questionId', i.question_id,
      'set', json(CASE WHEN r.id IS NOT NULL THEN json_object('slug', r.slug, 'version', r.version) END),
      'lesson', json(CASE WHEN i.lecture_id IS NOT NULL THEN json_object('lectureId', i.lecture_id, 'revision', i.lecture_revision) END),
      'response', json(x.response), 'correct', json(CASE WHEN NOT ${verdictsShown('a')} THEN 'null' WHEN x.correct THEN 'true' ELSE 'false' END),
      'answeredAt', x.answered_at)`,
  },
  conversation: {
    keys: [text('c.id')], from: 'tutor_conversations c ON c.user_id = owned.id',
    data: `json_object('kind', 'conversation', 'id', c.id, 'place', json(CASE c.kind
        WHEN 'practice' THEN json_object('kind', c.kind, 'attemptId', c.attempt_id, 'questionId', c.question_id)
        WHEN 'learning' THEN json_object('kind', c.kind, 'learningId', c.learning_id, 'lectureId', c.lecture_id, 'boardId', c.board_id)
        ELSE json_object('kind', c.kind) END),
      'title', c.title, 'updatedAt', c.updated_at)`,
  },
  turn: {
    keys: [text('c.id'), counter('t.turn_index')], from: 'tutor_conversations c ON c.user_id = owned.id JOIN tutor_turns t ON t.conversation_id = c.id',
    data: `json_object('kind', 'turn', 'conversationId', c.id, 'index', t.turn_index, 'question', t.question,
      'steers', json(COALESCE(t.steers, '[]')), 'reply', json(${shownTutorReply()}))`,
  },
  lectureFeedback: {
    keys: [text('f.id')], from: 'lecture_feedback f ON f.user_id = owned.id',
    data: `json_object('kind', 'lectureFeedback', 'id', f.id, 'lectureId', f.lecture_id, 'createdAt', f.created_at,
      'feedback', json_object('kind', f.kind, 'message', f.message, 'revision', f.revision, 'page', f.page, 'step', f.step))`,
  },
} satisfies Record<AccountExportRecord['kind'], ExportKind>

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

/**
 * The account export: every record of the signed-in account, a page at a time, each kind in key order. A page holds at
 * most `pageLimits.exportRecords` records within `pageLimits.exportBytes`, with room for one oversized first record. It names the account it
 * read, so a download whose session changes between pages fails rather than mix two accounts' records.
 */
async function exportPage(c: RequestContext, cursor: ExportCursor): Promise<AccountDataExportPage> {
  const accountId = c.get('actor').id
  const session = await sessionDigest(c)
  const { exportRecords, exportBytes } = pageLimits
  const now = Date.now()
  type ExportRow = { data: string | null; size: number } & Record<`key${number}`, string | number>
  const records: AccountExportRecord[] = []
  let last: string | null = null
  let remainingBytes = exportBytes as number
  for (const kind of names.slice(names.indexOf(cursor.kind))) {
    const { from, data, keys: keyFields } = kinds[kind]
    const keys = keyFields.map(key => key.column)
    const aliases = keys.map((_, index) => `key${index}`)
    const order = aliases.join(', ')
    const after = kind === cursor.kind ? cursor.after : start(kind)
    const marks = keys.map((_, index) => `?${index + 4}`)
    const count = exportRecords - records.length
    const candidates = `SELECT ${keys.map((key, index) => `${key} AS ${aliases[index]}`).join(', ')}, ${data} AS data
      FROM owned JOIN ${from} WHERE (${keys.join(', ')}) > (${marks.join(', ')}) ORDER BY ${order}`
    const sized = `SELECT *, length(CAST(data AS BLOB)) AS size FROM candidates ORDER BY ${order}`
    const bounded = bytePage(sized, order, { count, bytes: Math.max(1, remainingBytes) })
    const { results } = await c.env.DB.prepare(`WITH owned AS (SELECT ?1 AS id WHERE ${liveAccount('?1', '1', '?2')}),
        candidates AS (${candidates} LIMIT ${count + 1})
      SELECT ${order}, size, CASE WHEN
        ROW_NUMBER() OVER (ORDER BY ${order}) <= ${count}
        AND (${records.length === 0 ? 'page_start = 0 OR' : ''} page_start + size <= ${remainingBytes})
        THEN data END AS data FROM (${bounded}) ORDER BY ${order}`)
      .bind(accountId, session, now, ...after).all<ExportRow>()
    for (const row of results) {
      if (row.data === null) return { accountId, records, nextCursor: last }
      records.push(JSON.parse(row.data) as AccountExportRecord)
      remainingBytes -= row.size
      last = sortCursorOf(kind, ...keyFields.map((_, index) => row[`key${index}`]))
    }
  }
  return { accountId, records, nextCursor: null }
}

export const accountExportRoutes = new Hono<App>()
hostedRoute(accountExportRoutes)('GET', '/export', 'session', async c => {
  const page = await exportPage(c, readCursor(c.req.query('cursor')))
  // An empty page is either an account with nothing to export or a session that ended; the export's SQL does not say which.
  if (!page.records.length) {
    const access = await reauthorize(c, 'session')
    if (access.response) return access.response
  }
  return c.json(page)
})
