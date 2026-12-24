import { Hono } from 'hono'
import { z } from 'zod'
import {
  canLearn, dayMs, newId, pageLimits, tutorConversationLimits, tutorKinds, tutorLimits, type LearningOperation,
  type RecentTutorConversations, type TutorConversationList, type TutorConversationPage, type TutorConversationSummary,
  type TutorConversationTurn, type TutorKind, type TutorPlace, type TutorReply, type MaterialReference, type TutorReport,
  type TutorReportContext, type TutorReportSummary, type TutorTurnResult,
} from '@testready/shared'
import { visibleQuestion } from '../catalog/repository'
import { activeAccount, learningAccess, materialAccess, liveAccount, ownerAccess, savesConversations } from '../platform/access-sql'
import { auditStatement } from '../platform/audit'
import { denied, hostedRoute, reauthorize } from '../platform/authorization'
import { digest } from '../platform/digest'
import { badRequest, fail, pageOf, type App, type RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import {
  cursorOf, idField, idParam, keysetCursor, localeField, notFound, numberParam, parsed, parseValue, trimmedField, type KeysetCursor,
} from '../platform/request'
import type { CatalogEvidence } from './catalog-tools'
import { tutorOperations, uniqueVersions } from './materials'
import { hostedTutor, storedTutorReply, toolsRequestLimit, tutorImageField, tutorRequestLimit, type HostedTutorQuestion } from './run'
import { speechLimit, transcribeTutorQuestion } from './speech'

/**
 * One conversation model for every tutor (`tutor_conversations`, `tutor_turns`): a learner's conversation is about one
 * place, created by its first question, listed by its place, read a page of turns at a time, continued one turn at a time
 * and deleted by its learner. Each kind of conversation (Search, Practice, a learning's) registers its rules from its own
 * layer: who may reach its place, which turns still rest on what they were taught from, and how a question becomes the
 * tutor's input. Every statement binds the learner ?1, their session ?2 and the time ?3 before its own values.
 */

/** The columns of `tutor_conversations` that hold a conversation's place. */
const placeColumns = ['session_digest', 'attempt_id', 'question_id', 'learning_id', 'lecture_id', 'board_id'] as const
type PlaceColumns = Partial<Record<typeof placeColumns[number], string | null>>

/** A conversation as the store reads it: its summary, its kind and the question that opened it. */
/** SQL: learner `user` may start another conversation, within `tutorConversationLimits.perAccount`. */
const roomForConversation = (user: string) =>
  `(SELECT COUNT(*) FROM tutor_conversations WHERE user_id = ${user}) < ${tutorConversationLimits.perAccount}`

export interface StoredConversation extends TutorConversationSummary {
  kind: TutorKind
  /** The first recorded question, or null when the tutor answered on the learner's behalf or the conversation is new. */
  opening: string | null
}

/**
 * The teaching a turn was given, the same for every kind: the lecture it was about or whose checkpoint held its question,
 * at its published revision, and the learning's guide revision; each null when the turn had none.
 */
interface TeachingRevisions {
  lectureId: string | null
  lectureRevision: number | null
  guideRevision: number | null
}
const untaught: TeachingRevisions = { lectureId: null, lectureRevision: null, guideRevision: null }

/** A recorded turn with what it was taught from, as the store reads it for the next question. */
export interface StoredTurn extends TutorConversationTurn {
  reply: TutorReply
  evidence: MaterialReference[]
  catalog: CatalogEvidence[]
  /** Whether it still rests on what it was taught from (the kind's `readable`), so it is shown and continued from. */
  readable: boolean
  requestDigest: string
}

/**
 * What a kind adds to the tutor pipeline for one question: its source, context and checks (see `HostedTutorQuestion`) and
 * the teaching the turn is given, which its `readable` rule compares later. A kind whose first turn can be asked on the
 * learner's behalf names that request (`opening`) and the conversation's title then.
 */
type TutorTurnPlan = Omit<HostedTutorQuestion, 'message' | 'history' | 'earlier' | 'record' | 'locale' | 'image' | 'conversationId'> & {
  revisions?: TeachingRevisions
  opening?: { request: string; title: string }
}

/** The question a kind prepares: the conversation, the parsed request and the earlier turns that go with it. */
interface TutorTurnInput<Request> {
  conversation: StoredConversation
  request: Request & { question?: string }
  /** Includes a specific readable turn in the bounded history, even if older than the latest page. */
  focusTurn(index: number): Promise<StoredTurn | undefined>
}

/**
 * A kind of conversation. `place` reads the place a list query or a first question names (string fields), and `columns`
 * stores it. `reach(user, purpose)` is SQL over conversation `c` that admits learner `user` (an expression) to its place:
 * to read it and continue it, or (`create`) to start a conversation there. `readable(user)` is SQL over turn `t` of
 * conversation `c`, the one rule for whether what the turn rests on (`t.evidence`, `t.catalog`, `t.revisions`) is still in
 * the learner's reach: a turn is recorded only while it holds, and shown and continued from only while it does.
 * `report` is SQL over `c` giving the `TutorReportContext` a reported turn shows the owner and the learner's recent
 * conversations name; a kind without one is not reportable. `proposal` is SQL over turn `t` giving the drawing fields of
 * its reply, as they are now. `fields` are what its questions add to the request body.
 */
export interface TutorKindRules<Place, Fields extends z.ZodRawShape> {
  /** What a learner needs to list and read the kind's conversations; asking needs `tutorOperations[kind]`. */
  read: LearningOperation
  place: z.ZodType<Place>
  columns(c: RequestContext, place: Place): PlaceColumns | Promise<PlaceColumns>
  reach(user: string, purpose: 'read' | 'create'): string
  readable(user: string): string
  /** How long a conversation can be continued after it starts, when the kind's conversations are short-lived. */
  ttlMs?: number
  report?: string
  proposal?: string
  fields: Fields
  ask(c: RequestContext, input: TutorTurnInput<z.output<z.ZodObject<Fields>>>): Promise<TutorTurnPlan | Response>
}

/** Types a kind's rules, keeping its place and fields for `ask`. */
export const tutorKind = <Place, Fields extends z.ZodRawShape>(rules: TutorKindRules<Place, Fields>) => rules

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyKind = TutorKindRules<any, z.ZodRawShape>
export type TutorKinds = Record<TutorKind, AnyKind>

const askGrant = (kind: TutorKind) => tutorOperations[kind]
/** When a conversation of a kind started at `now` stops being continued: never, unless its kind is short-lived. */
const expiry = (rules: AnyKind, now: number) => rules.ttlMs === undefined ? null : now + rules.ttlMs

/** SQL: learner ?1, signed in with session ?2, may read conversation `c` of kind `kind` (`ask`: and ask in it). */
const learnerAccess = (kind: TutorKind, rules: AnyKind, purpose: 'read' | 'ask' | 'create') =>
  `c.user_id = ?1 AND c.kind = '${kind}' AND (c.expires_at IS NULL OR c.expires_at > ?3)
    AND ${liveAccount('?1', learningAccess(purpose === 'read' ? rules.read : askGrant(kind)), '?2')}
    AND ${rules.reach('?1', purpose === 'create' ? 'create' : 'read')}`

/**
 * SQL: the evidence of turn `t` is still in learner `user`'s reach: each material version is still the published revision
 * of a material in a live collection whose audience includes them, and each catalog search's questions are still visible
 * to them with the explain grant. Kinds whose turns rest on published content alone (Search, Practice) read with it.
 */
export const publishedEvidenceReadable = (user: string) => `NOT EXISTS (SELECT 1 FROM json_each(t.evidence) v WHERE NOT EXISTS (
    SELECT 1 FROM materials m WHERE m.id = json_extract(v.value, '$.materialId') AND m.published_revision = json_extract(v.value, '$.revision')
      AND ${materialAccess('m', user, 'audience', 'NULL')}))
  AND NOT EXISTS (SELECT 1 FROM json_each(t.catalog) e, json_each(e.value, '$.references') v WHERE NOT EXISTS (
    SELECT 1 FROM catalog_releases related JOIN collections source ON source.id = related.collection_id
    WHERE related.id = json_extract(v.value, '$.releaseId') AND ${visibleQuestion(user, 'related', 'source', 'audience')}
      AND EXISTS (SELECT 1 FROM users actor WHERE actor.id = ${user} AND ${learningAccess('ai.explain')})))`

/** A conversation title from its first question: the first line, shortened at a word boundary. */
function conversationTitle(question: string) {
  const line = question.split('\n')[0]!.replace(/\s+/g, ' ').trim()
  const max = tutorConversationLimits.title
  if (line.length <= max) return line
  const cut = line.slice(0, max - 1)
  return `${cut.slice(0, cut.lastIndexOf(' ') > max / 2 ? cut.lastIndexOf(' ') : cut.length)}…`
}

/** The text of a stored reply that later turns see: no inline image data, within `explanationChars`. */
function contextText(reply: TutorReply) {
  return reply.explanation.replace(/data:image\/[a-z+.-]+;base64,[\w+/=]+/gi, '').slice(0, tutorLimits.explanationChars)
}

const uniqueCatalog = (items: CatalogEvidence[]) => [...new Map(items.map(item => [JSON.stringify(item), item])).values()]

/** The earlier turns that go with a question: the latest readable ones whose evidence stays within the history caps. */
function historyOf(recent: StoredTurn[], focus?: StoredTurn) {
  let kept = recent.filter(turn => turn.readable).reverse()
  const over = (turns: StoredTurn[]) => uniqueVersions(turns.flatMap(turn => turn.evidence)).length > tutorLimits.historyMaterials ||
    uniqueCatalog(turns.flatMap(turn => turn.catalog)).length > tutorLimits.historyCatalog
  if (focus && !kept.includes(focus)) kept.unshift(focus)
  while (kept.length && (kept.length > tutorLimits.historyTurns || over(kept))) {
    const remove = kept.findIndex(turn => turn !== focus)
    if (remove < 0) return []
    kept.splice(remove, 1)
  }
  return kept
}

const summaryFields = `c.id, c.kind, c.attempt_id AS attemptId, c.question_id AS questionId, c.learning_id AS learningId,
  c.lecture_id AS lectureId, c.board_id AS boardId, c.title, c.updated_at AS updatedAt`
type SummaryRow = Omit<TutorConversationSummary, 'place'> & { kind: TutorKind; attemptId: string | null; questionId: string | null;
  learningId: string | null; lectureId: string | null; boardId: string | null }

function placeOf(row: SummaryRow): TutorPlace {
  if (row.kind === 'practice') return { kind: 'practice', attemptId: row.attemptId!, questionId: row.questionId! }
  if (row.kind === 'learning') return { kind: 'learning', learningId: row.learningId!, lectureId: row.lectureId, boardId: row.boardId }
  return { kind: 'search' }
}

const summaryOf = ({ id, title, updatedAt, ...row }: SummaryRow): TutorConversationSummary =>
  ({ id, place: placeOf({ id, title, updatedAt, ...row }), title, updatedAt })

/** The fields of turn `t` the store reads, with the proposal its reply staged as the kind's `proposal` rule reads it. */
const turnFields = (rules: AnyKind) => `t.id, t.turn_index AS "index", t.question, t.reply, t.steers,
  ${rules.proposal ?? 'NULL'} AS proposal, t.reported_at IS NOT NULL AS reported, t.evidence, t.catalog, t.request_digest AS requestDigest`
const turnFrom = 'FROM tutor_conversations c JOIN tutor_turns t ON t.conversation_id = c.id'
type TurnRow = Omit<StoredTurn, 'reply' | 'evidence' | 'catalog' | 'readable' | 'reported'> & {
  reply: string; steers: string | null; proposal: string | null; evidence: string; catalog: string; readable: number; reported: number
}

function storedTurn({ steers, proposal, ...row }: TurnRow): StoredTurn {
  const reply = JSON.parse(row.reply) as TutorReply
  const sent = steers ? JSON.parse(steers) as string[] : []
  return {
    ...row, reply: { ...reply, ...sent.length && { steers: sent }, ...proposal && JSON.parse(proposal) as Pick<TutorReply, 'proposal' | 'drawing'> },
    evidence: JSON.parse(row.evidence), catalog: JSON.parse(row.catalog), readable: row.readable === 1, reported: row.reported === 1,
  }
}

/** A turn as the learner sees it: its reply only while it still rests on what it was taught from. */
const shown = ({ id, index, question, reply, reported, readable }: StoredTurn): TutorConversationTurn =>
  ({ id, index, question, reply: readable ? reply : null, reported })

/** The run retention of the organization a run is in, in milliseconds, as SQL. */
const traceRetentionMs = `((SELECT trace_days FROM organization_settings settings WHERE settings.organization_id = tutor_runs.organization_id) * ${dayMs})`

/**
 * Removes tutor runs older than the site's trace retention, Search conversations past their continuity, and active runs
 * that outlived their time. Trace retention governs traces alone: a Practice or learning conversation, with its turns,
 * lives until its learner deletes it or their account goes.
 */
export function removeExpiredTutorRecords(db: D1Database) {
  const now = Date.now()
  return db.batch([
    db.prepare(`DELETE FROM tutor_runs WHERE started_at <= ?1 - ${traceRetentionMs}`).bind(now),
    db.prepare('DELETE FROM tutor_conversations WHERE expires_at <= ?1').bind(now),
    db.prepare('DELETE FROM active_tutor_runs WHERE expires_at <= ?1').bind(now),
  ])
}

/**
 * The tutor conversations of every kind in `kinds`: the routes learners use (`/tutor/conversations`, reports and run
 * control) and the owner's review of reported turns.
 */
export function tutorConversations(kinds: TutorKinds) {
  const entries = Object.entries(kinds) as [TutorKind, AnyKind][]
  /** SQL over conversation `c`: learner ?1 may read it (`ask`: and ask in it), whatever its kind. */
  const anyKind = (purpose: 'read' | 'ask') =>
    `CASE c.kind ${entries.map(([kind, rules]) => `WHEN '${kind}' THEN (${learnerAccess(kind, rules, purpose)})`).join(' ')} ELSE 0 END`

  const args = async (c: RequestContext) => [c.get('actor').id, await sessionDigest(c), Date.now()] as const

  async function find(c: RequestContext, id: string): Promise<StoredConversation | null> {
    const row = await c.env.DB.prepare(`SELECT ${summaryFields}, (SELECT question FROM tutor_turns WHERE conversation_id = c.id
        ORDER BY turn_index LIMIT 1) AS opening
      FROM tutor_conversations c WHERE c.id = ?4 AND ${anyKind('read')}`).bind(...await args(c), id)
      .first<SummaryRow & { opening: string | null }>()
    return row && { ...summaryOf(row), kind: row.kind, opening: row.opening }
  }

  /** The conversation's turns before `before`, newest first. */
  async function turns(c: RequestContext, conversation: StoredConversation, before: number, count: number) {
    const rules = kinds[conversation.kind]
    const { results } = await c.env.DB.prepare(`SELECT ${turnFields(rules)}, ${rules.readable('?1')} AS readable ${turnFrom}
      WHERE c.id = ?4 AND ${learnerAccess(conversation.kind, rules, 'read')} AND t.turn_index < ?5
      ORDER BY t.turn_index DESC LIMIT ?6`).bind(...await args(c), conversation.id, before, count).all<TurnRow>()
    return results.map(storedTurn)
  }

  async function submission(c: RequestContext, conversation: StoredConversation, submissionId: string) {
    const rules = kinds[conversation.kind]
    const row = await c.env.DB.prepare(`SELECT ${turnFields(rules)}, ${rules.readable('?1')} AS readable ${turnFrom}
      WHERE c.id = ?4 AND ${learnerAccess(conversation.kind, rules, 'read')} AND t.submission_id = ?5`)
      .bind(...await args(c), conversation.id, submissionId).first<TurnRow>()
    return row && storedTurn(row)
  }

  /**
   * A conversation of `kind` that would start now at the place whose `placeColumns` are bound ?4 to ?9, with the kind's
   * expiry ?10, as a row `c` the kind's rules read.
   */
  const placeRow = (kind: TutorKind) => `(SELECT ?1 AS user_id, '${kind}' AS kind,
    ${placeColumns.map((column, index) => `?${index + 4} AS ${column}`).join(', ')}, ?10 AS expires_at) c`
  const placeValues = (columns: PlaceColumns) => placeColumns.map(column => columns[column] ?? null)

  /** Whether the learner may ask at the place `columns` of `kind`: start a conversation there, or continue one. */
  async function askable(c: RequestContext, kind: TutorKind, columns: PlaceColumns) {
    return !!await c.env.DB.prepare(`SELECT 1 FROM ${placeRow(kind)} WHERE ${learnerAccess(kind, kinds[kind], 'create')}`)
      .bind(...await args(c), ...placeValues(columns), expiry(kinds[kind], Date.now())).first()
  }

  /** A place as a query names it: `?kind=` and the place's fields, as the kind's `place` names them. */
  const placeQuery = z.object({ kind: z.enum(tutorKinds) }).loose()
  async function queriedPlace(c: RequestContext, ...others: string[]) {
    const { kind, ...query } = parseValue(placeQuery, c.req.query())
    const fields = Object.fromEntries(Object.entries(query).filter(([name]) => !others.includes(name)))
    return { kind, columns: await kinds[kind].columns(c, parseValue(kinds[kind].place, fields)) }
  }

  const routes = new Hono<App>()
  const route = hostedRoute(routes)
  const lastTurn = Number.MAX_SAFE_INTEGER
  const changed = (c: RequestContext) => fail(c, 'conversation_changed', 409)

  // One place's conversations, newest first, `?cursor=` the page after.
  route('GET', '/tutor/conversations', 'session', async c => {
    const { kind, columns } = await queriedPlace(c, 'cursor')
    const rules = kinds[kind]
    const cursor: KeysetCursor | null = keysetCursor(c.req.query('cursor'))
    const { results } = await c.env.DB.prepare(`SELECT ${summaryFields} FROM tutor_conversations c
      WHERE ${learnerAccess(kind, rules, 'read')} ${placeColumns.map((column, index) => `AND c.${column} IS ?${index + 4}`).join(' ')}
        AND (?10 IS NULL OR (c.updated_at, c.id) < (?10, ?11))
      ORDER BY c.updated_at DESC, c.id DESC LIMIT ?12`)
      .bind(...await args(c), ...placeValues(columns), cursor?.time ?? null, cursor?.id ?? null, pageLimits.tutorConversations + 1)
      .all<SummaryRow>()
    // A place the learner cannot reach has no conversations to list.
    if (!results.length && !await askable(c, kind, columns)) return notFound(c)
    const { page, last } = pageOf(results, pageLimits.tutorConversations)
    return c.json({ conversations: page.map(summaryOf), nextCursor: last ? cursorOf(last.updatedAt, last.id) : null } satisfies TutorConversationList)
  })

  // The learner's latest conversations of a kind across its places, named as a reported turn's context names them.
  route('GET', '/tutor/conversations/recent', 'session', async c => {
    const kind = parseValue(z.enum(tutorKinds), c.req.query('kind'))
    const rules = kinds[kind]
    if (!rules.report) return badRequest()
    const { results } = await c.env.DB.prepare(`SELECT ${summaryFields}, ${rules.report} AS context FROM tutor_conversations c
      WHERE ${learnerAccess(kind, rules, 'read')} ORDER BY c.updated_at DESC, c.id DESC LIMIT ?4`)
      .bind(...await args(c), tutorConversationLimits.recent).all<SummaryRow & { context: string }>()
    return c.json({
      conversations: results.map(({ context, ...row }) => ({ ...summaryOf(row), context: JSON.parse(context) as TutorReportContext })),
    } satisfies RecentTutorConversations)
  })

  // A spoken question for a conversation at a place, named as a list query names it, as text the learner edits and asks.
  route('POST', '/tutor/transcriptions', 'session', speechLimit, async c => {
    const { kind, columns } = await queriedPlace(c, 'locale')
    if (!canLearn(c.get('actor'), askGrant(kind))) return denied(c)
    return transcribeTutorQuestion(c, () => askable(c, kind, columns))
  })

  // A page of a conversation's turns, oldest first; `?before=` the index the previous page started at.
  route('GET', '/tutor/conversations/:id', 'session', async c => {
    const start = c.req.query('before')
    const before = start === undefined ? lastTurn : numberParam(start, 1)
    const conversation = await find(c, idParam(c, 'id'))
    if (!conversation) return notFound(c)
    const pageSize = pageLimits.tutorTurns
    const [rows, askable] = await Promise.all([
      turns(c, conversation, before, pageSize + 1),
      c.env.DB.prepare(`SELECT COALESCE((SELECT MAX(turn_index) FROM tutor_turns WHERE conversation_id = c.id), 0) AS last
        FROM tutor_conversations c WHERE c.id = ?4 AND ${learnerAccess(conversation.kind, kinds[conversation.kind], 'ask')}`)
        .bind(...await args(c), conversation.id).first<number>('last'),
    ])
    const { page, last } = pageOf(rows, pageSize)
    const { kind: _kind, opening: _opening, ...summary } = conversation
    return c.json({
      conversation: summary, turns: page.reverse().map(shown), before: last?.index,
      available: askable !== null && askable < tutorConversationLimits.turns,
    } satisfies TutorConversationPage)
  })

  const questionFields = {
    previous: z.number().int().min(0), submissionId: idField, question: trimmedField(tutorLimits.questionChars).optional(),
    locale: localeField, image: tutorImageField.optional(),
  }
  const questionBody = z.discriminatedUnion('kind', entries.map(([kind, rules]) =>
    z.strictObject({ kind: z.literal(kind), place: rules.place.optional(), ...questionFields, ...rules.fields })) as
    unknown as [z.ZodObject<{ kind: z.ZodLiteral<TutorKind> }>])
  type Question = z.output<z.ZodObject<typeof questionFields>> & { kind: TutorKind; place?: unknown }

  /**
   * Asks the tutor in a conversation. The first question names the place and creates the conversation with the reply, so
   * a question that fails leaves no conversation behind. A retried submission returns the turn it recorded.
   */
  route('POST', '/tutor/conversations/:id/turns', 'session', tutorRequestLimit, async c => {
    const body = await parsed(c, questionBody) as Question
    const { kind, place, previous, submissionId } = body
    const rules = kinds[kind]
    if (!canLearn(c.get('actor'), askGrant(kind))) return denied(c)
    const id = idParam(c, 'id')
    const existing = await find(c, id)
    if (existing ? existing.kind !== kind : place === undefined) return notFound(c)
    if (place !== undefined && previous !== 0) return changed(c)
    const requestDigest = await digest(JSON.stringify(body))
    const resultOf = (turn: TutorConversationTurn, created?: TutorConversationSummary): TutorTurnResult =>
      created ? { turn, conversation: created } : { turn }
    async function replay(conversation: StoredConversation) {
      const saved = await submission(c, conversation, submissionId)
      if (!saved) return null
      if (saved.requestDigest !== requestDigest) return changed(c)
      const { kind: _kind, opening: _opening, ...summary } = conversation
      return c.json(resultOf(shown(saved), place !== undefined && saved.index === 1 ? summary : undefined))
    }
    const replayed = existing && await replay(existing)
    if (replayed) return replayed

    const [actor, session, now] = await args(c)
    let conversation: StoredConversation
    let columns: PlaceColumns = {}
    if (existing) conversation = existing
    else {
      const taken = await c.env.DB.prepare('SELECT 1 FROM tutor_conversations WHERE id = ?').bind(id).first()
      if (taken) return notFound(c)
      // Checked before the run so a learner at the limit spends nothing on a turn its write would refuse.
      if (!await c.env.DB.prepare(`SELECT ${roomForConversation('?1')} AS room`).bind(actor).first<number>('room')) {
        return fail(c, 'conversation_limit', 409)
      }
      columns = await rules.columns(c, place)
      // A place the learner cannot ask at has no conversation to start.
      if (!await askable(c, kind, columns)) return notFound(c)
      const summary = summaryOf({
        id, kind, title: '', updatedAt: now, attemptId: columns.attempt_id ?? null,
        questionId: columns.question_id ?? null, learningId: columns.learning_id ?? null, lectureId: columns.lecture_id ?? null,
        boardId: columns.board_id ?? null,
      })
      conversation = { ...summary, kind, opening: null }
    }
    const recent = existing ? await turns(c, existing, lastTurn, tutorLimits.historyTurns) : []
    if ((recent[0]?.index ?? 0) !== previous) return (existing && await replay(existing)) ?? changed(c)
    if (previous >= tutorConversationLimits.turns) return fail(c, 'conversation_full', 409)
    let history = historyOf(recent)

    const plan = await rules.ask(c, {
      conversation, request: body,
      async focusTurn(index) {
        if (!existing || index > previous) return
        const turn = recent.find(entry => entry.index === index) ?? (await turns(c, existing, index + 1, 1))[0]
        if (!turn?.readable || turn.index !== index) return
        const focused = historyOf(recent, turn)
        if (!focused.length) return
        history = focused
        return turn
      },
    })
    if (plan instanceof Response) return plan
    const { revisions = untaught, opening, ...question } = plan
    // Only a kind's first turn may be asked on the learner's behalf.
    if (body.question === undefined && (previous !== 0 || !opening)) return badRequest()
    const message = body.question ?? opening!.request
    if (!existing) conversation.title = conversationTitle(body.question ?? opening!.title)
    const earlier = {
      materials: uniqueVersions(history.flatMap(turn => turn.evidence)),
      catalog: uniqueCatalog(history.flatMap(turn => turn.catalog)),
    }
    const { kind: _kind, opening: _opening, ...created } = conversation
    const db = c.env.DB

    return hostedTutor(c, {
      ...question, locale: body.locale, image: body.image, conversationId: id, message,
      history: history.map(turn => ({ message: turn.question ?? opening?.request ?? '', steers: turn.reply.steers, explanation: contextText(turn.reply) })),
      earlier: earlier.materials,
      async record(run, { reply, materials, catalog, matches }) {
        const { steers, ...stored } = storedTutorReply(reply)
        const taught = [JSON.stringify(uniqueVersions([...earlier.materials, ...materials])),
          JSON.stringify(uniqueCatalog([...earlier.catalog, ...catalog])), JSON.stringify(revisions)] as const
        const recorded = 'EXISTS (SELECT 1 FROM tutor_turns WHERE id = ?1)'
        // Whether the conversation's place is still the learner's to ask at, and the kind's rule still holds for what
        // the turn rests on: why a turn was not recorded, when it was not.
        const probe = db.prepare(`SELECT ${learnerAccess(kind, rules, existing ? 'ask' : 'create')} AS reachable,
            ${rules.readable('?1')} AS readable, ${existing ? 1 : roomForConversation('?1')} AS room
          FROM ${existing ? '(SELECT * FROM tutor_conversations WHERE id = ?4) c' : placeRow(kind)},
            (SELECT ?11 AS evidence, ?12 AS catalog, ?13 AS revisions) t`)
          .bind(actor, session, now, ...existing ? [id, ...Array(6).fill(null)] : [...placeValues(columns), expiry(rules, now)], ...taught)
        const statements = [
          ...(existing ? [] : [db.prepare(`INSERT INTO tutor_conversations (id, user_id, kind, ${placeColumns.join(', ')}, title, updated_at, expires_at)
            SELECT ?11, ?1, '${kind}', ${placeColumns.map(column => `c.${column}`).join(', ')}, ?12, ?3, c.expires_at FROM ${placeRow(kind)}
            WHERE ${learnerAccess(kind, rules, 'create')}
              AND ${roomForConversation('?1')}
            ON CONFLICT(id) DO NOTHING`).bind(actor, session, now, ...placeValues(columns), expiry(rules, now), id, conversation.title)]),
          db.prepare(`INSERT INTO tutor_turns (id, conversation_id, turn_index, submission_id, request_digest, locale, question, reply,
              steers, evidence, catalog, revisions)
            SELECT ?4, c.id, ?6 + 1, ?7, ?8, ?14, ?9, ?10, CASE WHEN ${savesConversations('?1')} THEN ?15 END, t.evidence, t.catalog,
              t.revisions
            FROM tutor_conversations c, (SELECT ?11 AS evidence, ?12 AS catalog, ?13 AS revisions) t
            WHERE c.id = ?5 AND ${learnerAccess(kind, rules, 'ask')}
              AND ?6 = COALESCE((SELECT MAX(turn_index) FROM tutor_turns WHERE conversation_id = c.id), 0)
              AND ?6 < ${tutorConversationLimits.turns} AND ${rules.readable('?1')} AND EXISTS (SELECT 1 FROM tutor_runs WHERE id = ?4)
            ON CONFLICT DO NOTHING`).bind(actor, session, Date.now(), run.id, id, previous, submissionId, requestDigest, body.question ?? null,
            JSON.stringify(stored), ...taught, body.locale.code, steers?.length ? JSON.stringify(steers) : null),
          probe,
          // A proposal the reply staged on a board stays with its turn.
          db.prepare(`UPDATE tutor_proposals SET expires_at = NULL, turn_id = ?1
            WHERE id = ?2 AND user_id = ?3 AND turn_id IS NULL AND ${recorded}`).bind(run.id, reply.proposalId ?? null, actor),
          // A new conversation was created at its first turn's time.
          ...(existing ? [db.prepare(`UPDATE tutor_conversations SET updated_at = MAX(updated_at, ?3) WHERE id = ?2 AND ${recorded}`)
            .bind(run.id, id, Date.now())] : []),
          // A first question whose turn was refused leaves no conversation behind.
          ...(existing ? [] : [db.prepare(`DELETE FROM tutor_conversations AS c WHERE c.id = ?1 AND c.user_id = ?2
            AND NOT EXISTS (SELECT 1 FROM tutor_turns t WHERE t.conversation_id = c.id)`).bind(id, actor)]),
        ]
        const { recorded: answered, results } = await run.commit(statements)
        if (answered) {
          const turn = { id: run.id, index: previous + 1, question: body.question ?? null, reply: { ...reply, explanation: stored.explanation }, reported: false }
          return { ...resultOf(turn, existing ? undefined : created), ...(matches && { matches }) }
        }
        const saved = await submission(c, conversation, submissionId)
        if (saved) {
          if (saved.requestDigest !== requestDigest) return changed(c)
          // A first question recorded by a concurrent retry returns the conversation as that retry created it.
          const recordedConversation = existing || saved.index !== 1 ? null : await find(c, id)
          if (!recordedConversation) return c.json(resultOf(shown(saved)))
          const { kind: _storedKind, opening: _storedOpening, ...summary } = recordedConversation
          return c.json(resultOf(shown(saved), summary))
        }
        const access = await reauthorize(c, askGrant(kind))
        if (access.response) return access.response
        const why = results[statements.indexOf(probe)]!.results[0] as { reachable: number; readable: number; room: number } | undefined
        if (why && !why.room) return fail(c, 'conversation_limit', 409)
        return why?.reachable && why.readable ? changed(c) : fail(c, 'tutor_context_changed', 409)
      },
    })
  })

  // A learner may delete their own conversation even after losing access to its place.
  route('DELETE', '/tutor/conversations/:id', 'session', async c => {
    const { results } = await c.env.DB.prepare(`DELETE FROM tutor_conversations AS c
      WHERE c.id = ?3 AND c.user_id = ?1 AND ${liveAccount('?1', '1', '?2')} RETURNING id`)
      .bind(c.get('actor').id, await sessionDigest(c), idParam(c, 'id')).all()
    return results.length ? c.body(null, 204) : notFound(c)
  })

  const reportable = entries.filter(([, rules]) => rules.report)

  /** A learner shares one of their turns with the site owner, while they can still read it. */
  route('POST', '/tutor/turns/:id/report', 'session', toolsRequestLimit, async c => {
    await parsed(c, z.strictObject({ share: z.literal(true) }))
    const result = await c.env.DB.prepare(`UPDATE tutor_turns AS t SET reported_at = COALESCE(reported_at, ?3)
      WHERE t.id = ?4 AND EXISTS (SELECT 1 FROM tutor_conversations c WHERE c.id = t.conversation_id
        AND CASE c.kind ${reportable.map(([kind, rules]) => `WHEN '${kind}' THEN (${learnerAccess(kind, rules, 'read')} AND ${rules.readable('?1')})`).join(' ')} ELSE 0 END)`)
      .bind(...await args(c), idParam(c, 'id')).run()
    return result.meta.changes === 1 ? c.body(null, 204) : notFound(c)
  })

  const steerBody = z.strictObject({ text: trimmedField(tutorLimits.steerChars) })
  const liveRun = `r.id = ?4 AND r.user_id = ?1 AND r.expires_at > ?3 AND r.state = 'running'`
  /**
   * A run's conversation is the learner's and in their reach, or (while the run records the conversation's first turn) no
   * conversation yet, with the learner holding the kind's grant to ask.
   */
  const runConversation = `(EXISTS (SELECT 1 FROM tutor_conversations c WHERE c.id = r.conversation_id AND c.kind = r.kind AND ${anyKind('ask')})
    OR (NOT EXISTS (SELECT 1 FROM tutor_conversations c WHERE c.id = r.conversation_id)
      AND CASE r.kind ${entries.map(([kind]) => `WHEN '${kind}' THEN ${liveAccount('?1', learningAccess(askGrant(kind)), '?2')}`).join(' ')} ELSE 0 END))`

  route('POST', '/tutor/runs/:id/steers', 'session', async c => {
    const { text } = await parsed(c, steerBody)
    const values = [...await args(c), idParam(c, 'id')] as const
    const [result, run] = await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO tutor_steers (id, run_id, user_id, text)
        SELECT ?5, r.id, r.user_id, ?6 FROM active_tutor_runs r
        WHERE ${liveRun} AND ${runConversation} AND (SELECT COUNT(*) FROM tutor_steers WHERE run_id = ?4) < ?7`)
        .bind(...values, newId(), text, tutorLimits.steers),
      c.env.DB.prepare(`SELECT 1 FROM active_tutor_runs r WHERE ${liveRun} AND ${runConversation}`).bind(...values),
    ])
    if (result!.meta.changes) return c.body(null, 204)
    return run!.results.length ? fail(c, 'tutor_steer_limit', 429) : notFound(c)
  })

  route('POST', '/tutor/runs/:id/stop', 'session', async c => {
    const result = await c.env.DB.prepare(`UPDATE active_tutor_runs AS r SET state = 'stopped'
      WHERE ${liveRun} AND ${liveAccount('?1', '1', '?2')}`).bind(...await args(c), idParam(c, 'id')).run()
    return result.meta.changes ? c.body(null, 204) : notFound(c)
  })

  /**
   * Turns learners shared with the site owner, as the owner reviews them: only while the learner's account is active with
   * the kind's grant and the learner could still read the turn. Reading one is audited. The owner is ?1 with session ?2;
   * the kinds' rules read for the learner (`c.user_id`), so a reportable kind's rules bind neither a session nor the time.
   */
  const reportedTurns = `FROM tutor_turns t JOIN tutor_conversations c ON c.id = t.conversation_id LEFT JOIN tutor_runs run ON run.id = t.id
    WHERE ${ownerAccess('?1', '?2')} AND t.reported_at IS NOT NULL
      AND CASE c.kind ${reportable.map(([kind, rules]) => `WHEN '${kind}' THEN (EXISTS (SELECT 1 FROM users actor
        WHERE actor.id = c.user_id AND ${activeAccount('actor')} AND ${learningAccess(rules.read)})
        AND ${rules.reach('c.user_id', 'read')} AND ${rules.readable('c.user_id')})`).join(' ')} ELSE 0 END`
  const reportContext = `CASE c.kind ${reportable.map(([kind, rules]) => `WHEN '${kind}' THEN ${rules.report}`).join(' ')} END`

  const reports = {
    async list(c: RequestContext, cursor: KeysetCursor | null) {
      const { results } = await c.env.DB.prepare(`SELECT t.id, c.kind, c.title, t.locale, t.reported_at AS reportedAt ${reportedTurns}
        ${cursor ? 'AND (t.reported_at, t.id) < (?3, ?4)' : ''}
        ORDER BY t.reported_at DESC, t.id DESC LIMIT ${pageLimits.tutorReports + 1}`)
        .bind(c.get('actor').id, await sessionDigest(c), ...(cursor ? [cursor.time, cursor.id] : []))
        .all<TutorReportSummary>()
      const { page, last } = pageOf(results, pageLimits.tutorReports)
      return { reports: page, nextCursor: last ? cursorOf(last.reportedAt, last.id) : null }
    },
    async review(c: RequestContext, id: string): Promise<TutorReport | null> {
      const values = [c.get('actor').id, await sessionDigest(c), id] as const
      const scope = `${reportedTurns} AND t.id = ?3`
      const db = c.env.DB
      const [selection] = await db.batch([
        db.prepare(`SELECT t.id, c.kind, c.title, t.locale, t.reported_at AS reportedAt, t.question, t.reply, ${reportContext} AS context,
          run.trace, run.status ${scope}`).bind(...values),
        auditStatement(db, { actor: values[0], session: values[1], action: 'tutor.report_read', target: id },
          { sql: `EXISTS (SELECT 1 ${scope})`, args: values }),
      ])
      const row = selection!.results[0] as (Omit<TutorReport, 'reply' | 'trace' | 'context'> & { reply: string; trace: string | null; context: string }) | undefined
      if (!row) return null
      const { reply, trace, context, ...report } = row
      const { explanation, citations } = JSON.parse(reply) as TutorReply
      return {
        ...report, context: JSON.parse(context) as TutorReportContext,
        reply: { explanation, citations: citations?.map(({ source: _source, ...citation }) => citation) },
        trace: trace === null ? null : JSON.parse(trace) as object,
      }
    },
  }

  /**
   * SQL over turn `t` of conversation `c`, whatever its kind: its stored reply as learner ?1 with session ?2 sees it at time ?3.
   */
  const shownReply = () => `CASE c.kind ${entries.map(([kind, rules]) => `WHEN '${kind}' THEN CASE WHEN ${learnerAccess(kind, rules, 'read')} AND ${rules.readable('?1')}
    THEN json_patch(t.reply, COALESCE(${rules.proposal ?? 'NULL'}, '{}')) END`).join(' ')} END`

  return { routes, reports, shownReply }
}
