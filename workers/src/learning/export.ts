import { getCookie } from 'hono/cookie'
import { learningExportLimits, type LearningExportPage, type LearningExportRecord } from '@testready/shared'
import { liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'
import { badRequest, uuid, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'

interface ExportKind {
  /** Columns that order the kind's records and resume after the last one exported; all text except a trailing `index`. */
  keys: string[]
  from: string
  data: string
}

const ownedSpaces = 'personal_learning_spaces p ON p.user_id = owned.id'

// The order of this object is the order of the export, and of `LearningExportRecord`.
const exportKinds = {
  space: { keys: ['p.id'], from: ownedSpaces, data: "json_object('kind', 'space', 'id', p.id, 'title', p.title)" },
  topic: {
    keys: ['t.space_id', 't.topic_id'], from: `${ownedSpaces} JOIN personal_learning_topics t ON t.space_id = p.id`,
    data: "json_object('kind', 'topic', 'spaceId', t.space_id, 'topicId', t.topic_id)",
  },
  source: {
    keys: ['s.id'], from: `${ownedSpaces} JOIN personal_learning_sources s ON s.space_id = p.id`,
    data: "json_object('kind', 'source', 'id', s.id, 'spaceId', s.space_id, 'title', s.title, 'sections', json(s.sections))",
  },
  canvas: {
    keys: ['b.id'], from: `${ownedSpaces} JOIN personal_learning_canvases b ON b.space_id = p.id`,
    data: "json_object('kind', 'canvas', 'id', b.id, 'spaceId', b.space_id, 'title', b.title, 'goal', b.goal, 'items', json(b.items))",
  },
  lesson_canvas: {
    keys: ['b.lesson_id'], from: 'learning_canvases b ON b.user_id = owned.id',
    data: "json_object('kind', 'lesson_canvas', 'lessonId', b.lesson_id, 'items', json(b.items))",
  },
  tutor_canvas: {
    keys: ['o.id'],
    from: 'tutor_canvas_outputs o ON o.user_id = owned.id AND (o.note_items IS NOT NULL OR o.drawing_items IS NOT NULL)',
    data: `json_object('kind', 'tutor_canvas', 'id', o.id, 'canvas', o.kind, 'canvasId', o.canvas_id,
      'notes', json(o.note_items), 'drawing', json(o.drawing_items))`,
  },
  progress: {
    keys: ['p.lesson_id'], from: 'learning_progress p ON p.user_id = owned.id',
    data: `json_object('kind', 'progress', 'lessonId', p.lesson_id, 'revision', p.revision,
      'completed', json(CASE p.completed WHEN 1 THEN 'true' ELSE 'false' END))`,
  },
  session: {
    keys: ['s.id'], from: 'learning_sessions s ON s.user_id = owned.id',
    data: `json_object('kind', 'session', 'id', s.id, 'spaceId', COALESCE(s.guided_space_id, s.personal_space_id),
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
    return uuid.test(part) ? part : badRequest()
  })
  return { kind: kind as KindName, after }
}

/**
 * One page of the signed-in learner's learning data. Each kind is read in key order after the cursor, so every page costs
 * the same however far the export has got; one batch reads the rest of the cursor's kind and the start of each later kind.
 */
export async function exportLearning(c: RequestContext, cursor: ReturnType<typeof readExportCursor>): Promise<LearningExportPage> {
  const { DB } = c.env
  const accountId = c.get('actor').id
  const session = await digest(getCookie(c, SESSION_COOKIE)!)
  const size = learningExportLimits.page
  const kinds = kindNames.slice(kindNames.indexOf(cursor.kind))
  const pages = await DB.batch<{ data: string } & Record<`key${number}`, string | number>>(kinds.map(name => {
    const { keys, from, data } = exportKinds[name]
    const after = name === cursor.kind ? cursor.after : start(name)
    const marks = keys.map((_, index) => `?${index + 3}`)
    return DB.prepare(`WITH owned AS (SELECT ?1 AS id WHERE ${liveAccount('?1', '1', '?2')})
      SELECT ${keys.map((key, index) => `${key} AS key${index}`).join(', ')}, ${data} AS data
      FROM owned JOIN ${from} WHERE (${keys.join(', ')}) > (${marks.join(', ')})
      ORDER BY ${keys.join(', ')} LIMIT ?${keys.length + 3}`).bind(accountId, session, ...after, size)
  }))
  const rows = kinds.flatMap((kind, index) => pages[index]!.results.map(row => ({ kind, row }))).slice(0, size)
  const last = rows.at(-1)
  return {
    accountId,
    records: rows.map(({ row }) => JSON.parse(row.data) as LearningExportRecord),
    nextCursor: rows.length === size && last
      ? [last.kind, ...exportKinds[last.kind].keys.map((_, index) => last.row[`key${index}`])].join(':') : null,
  }
}
