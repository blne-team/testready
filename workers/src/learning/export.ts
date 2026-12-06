import { learningExportLimits, uuidPattern, type LearningExportPage, type LearningExportRecord } from '@testready/shared'
import { liveAccount } from '../platform/access-sql'
import { badRequest, pageOf, type RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'

interface ExportKind {
  /** Columns that order the kind's records and resume after the last one exported; all text except a trailing `index`. */
  keys: string[]
  from: string
  data: string
}

const ownedLearnings = 'learnings g ON g.owner_id = owned.id'

// The order of this object is the order of the export, and of `LearningExportRecord`. Learnings the account created are
// exported whole, as their drafts with their syllabus, lecture canvases and tutor guide; of staff learnings, only what the
// learner added.
const exportKinds = {
  learning: {
    keys: ['g.id'], from: `${ownedLearnings} LEFT JOIN learning_guides guide ON guide.learning_id = g.id`,
    data: `json_object('kind', 'learning', 'id', g.id, 'collectionId', g.collection_id, 'title', json_extract(g.draft, '$.title'),
      'description', json_extract(g.draft, '$.description'), 'references', json(json_extract(g.draft, '$.references')),
      'guide', guide.instructions)`,
  },
  module: {
    keys: ['m.id'], from: `${ownedLearnings} JOIN learning_modules m ON m.learning_id = g.id`,
    data: `json_object('kind', 'module', 'id', m.id, 'learningId', m.learning_id, 'title', json_extract(m.draft, '$.title'),
      'position', json_extract(m.draft, '$.position'), 'description', json_extract(m.draft, '$.description'))`,
  },
  lecture: {
    keys: ['l.id'], from: `${ownedLearnings} JOIN learning_lectures l ON l.learning_id = g.id`,
    data: `json_object('kind', 'lecture', 'id', l.id, 'learningId', l.learning_id, 'moduleId', l.module_id,
      'title', json_extract(l.draft, '$.title'), 'position', json_extract(l.draft, '$.position'),
      'objectives', json_extract(l.draft, '$.objectives'), 'references', json(json_extract(l.draft, '$.references')),
      'links', json(json_extract(l.draft, '$.links')), 'practice', json(json_extract(l.draft, '$.practice')),
      'items', json(json_extract(l.draft, '$.items')), 'deck', json(json_extract(l.draft, '$.deck')))`,
  },
  material: {
    keys: ['s.id'], from: 'learner_materials s ON s.user_id = owned.id',
    data: "json_object('kind', 'material', 'id', s.id, 'learningId', s.learning_id, 'title', s.title, 'sections', json(s.sections))",
  },
  board: {
    keys: ['b.id'], from: 'learning_boards b ON b.user_id = owned.id',
    data: "json_object('kind', 'board', 'id', b.id, 'learningId', b.learning_id, 'title', b.title, 'goal', b.goal, 'items', json(b.items))",
  },
  lecture_board: {
    keys: ['b.lecture_id'], from: 'lecture_boards b ON b.user_id = owned.id',
    data: "json_object('kind', 'lecture_board', 'lectureId', b.lecture_id, 'items', json(b.items))",
  },
  tutor_canvas: {
    keys: ['o.id'],
    from: 'tutor_canvas_outputs o ON o.user_id = owned.id AND (o.note_items IS NOT NULL OR o.drawing_items IS NOT NULL)',
    data: `json_object('kind', 'tutor_canvas', 'id', o.id, 'canvas', o.kind, 'canvasId', o.canvas_id,
      'notes', json(o.note_items), 'drawing', json(o.drawing_items))`,
  },
  progress: {
    keys: ['p.lecture_id'], from: 'lecture_progress p ON p.user_id = owned.id',
    data: `json_object('kind', 'progress', 'lectureId', p.lecture_id, 'revision', p.revision,
      'completed', json(CASE p.completed WHEN 1 THEN 'true' ELSE 'false' END))`,
  },
  quiz_answer: {
    keys: ['a.lecture_id', 'a.slide_id'], from: 'lecture_quiz_answers a ON a.user_id = owned.id',
    data: `json_object('kind', 'quiz_answer', 'lectureId', a.lecture_id, 'slideId', a.slide_id, 'questionId', a.question_id,
      'selected', a.selected, 'correct', json(CASE a.correct WHEN 1 THEN 'true' ELSE 'false' END), 'aiFeedback', a.ai_feedback,
      'answeredAt', a.answered_at)`,
  },
  session: {
    keys: ['s.id'], from: 'learning_sessions s ON s.user_id = owned.id',
    data: `json_object('kind', 'session', 'id', s.id, 'learningId', s.learning_id,
      'title', s.title, 'goal', s.goal, 'updatedAt', s.updated_at)`,
  },
  session_question: {
    keys: ['s.id', 't.turn_index'], from: 'learning_sessions s ON s.user_id = owned.id JOIN learning_session_turns t ON t.session_id = s.id',
    data: "json_object('kind', 'session_question', 'sessionId', s.id, 'index', t.turn_index, 'question', t.question)",
  },
} satisfies Record<LearningExportRecord['kind'], ExportKind>

type KindName = keyof typeof exportKinds
const kindNames = Object.keys(exportKinds) as KindName[]
type Position = (string | number)[]

/** Before the first record of a kind: every text key sorts after '' and every turn index after -1. */
const start = (kind: KindName): Position => exportKinds[kind].keys.map(key => key.endsWith('turn_index') ? -1 : '')

/** Reads a cursor of the form `kind:key[:key]`, naming the last record a page returned. */
export function readExportCursor(value: string | undefined): { kind: KindName; after: Position } {
  if (value === undefined) return { kind: kindNames[0]!, after: start(kindNames[0]!) }
  const [kind, ...parts] = value.split(':')
  if (!kindNames.includes(kind as KindName)) return badRequest()
  const keys = exportKinds[kind as KindName].keys
  if (parts.length !== keys.length) return badRequest()
  const after = keys.map((key, index) => {
    const part = parts[index]!
    if (key.endsWith('turn_index')) return /^\d{1,9}$/.test(part) ? Number(part) : badRequest()
    return uuidPattern.test(part) ? part : badRequest()
  })
  return { kind: kind as KindName, after }
}

/**
 * One page of the signed-in learner's learning data: each kind in key order, reading one record past the page so the last
 * page says it is the last.
 */
export async function exportLearning(c: RequestContext, cursor: ReturnType<typeof readExportCursor>): Promise<LearningExportPage> {
  const { DB } = c.env
  const accountId = c.get('actor').id
  const session = await sessionDigest(c)
  const size = learningExportLimits.page
  const kinds = kindNames.slice(kindNames.indexOf(cursor.kind))
  type ExportRow = { data: string } & Record<`key${number}`, string | number>
  const rows: { kind: KindName; row: ExportRow }[] = []
  for (const kind of kinds) {
    const { keys, from, data } = exportKinds[kind]
    const after = kind === cursor.kind ? cursor.after : start(kind)
    const marks = keys.map((_, index) => `?${index + 3}`)
    const { results } = await DB.prepare(`WITH owned AS (SELECT ?1 AS id WHERE ${liveAccount('?1', '1', '?2')})
      SELECT ${keys.map((key, index) => `${key} AS key${index}`).join(', ')}, ${data} AS data
      FROM owned JOIN ${from} WHERE (${keys.join(', ')}) > (${marks.join(', ')})
      ORDER BY ${keys.join(', ')} LIMIT ?${keys.length + 3}`).bind(accountId, session, ...after, size + 1 - rows.length).all<ExportRow>()
    for (const row of results) rows.push({ kind, row })
    if (rows.length > size) break
  }
  const { page, last } = pageOf(rows, size)
  return {
    accountId,
    records: page.map(({ row }) => JSON.parse(row.data) as LearningExportRecord),
    nextCursor: last ? [last.kind, ...exportKinds[last.kind].keys.map((_, index) => last.row[`key${index}`])].join(':') : null,
  }
}
