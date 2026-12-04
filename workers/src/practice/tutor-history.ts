import { getCookie } from 'hono/cookie'
import type { TutorFollowUp } from '../../../packages/shared/src/saas'
import { practiceTutorTurnLimit, type PracticeTutorReport, type PracticeTutorReportSummary, type SavedPracticeTutorTurn, type TutorReply } from '../../../packages/shared/src/tutor-media'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { practiceTutorAccess } from './repository'
import type { TutorExecutionTrace } from '../tutor/agent'
import { consentedContent, storedContent, traceRetentionMs } from '../tutor/run'
import { emptyTutorContext, nextTutorContext, tutorPrompt, type CatalogEvidence, type TutorContext } from '../tutor/history'
import type { MaterialVersion } from '../tutor/materials'

/** A Practice Tutor conversation can be resumed for this long after it starts. */
const conversationWindow = 30 * 24 * 60 * 60 * 1000
const access = practiceTutorAccess('?1', '?2', '?3', '?7')

/**
 * Removes expired Practice Tutor conversations and runs. Saved content follows the site's retention; a run whose
 * conversation is still open is kept until the conversation expires, because its turn depends on it.
 */
export function removeExpiredPracticeTutorRecords(db: D1Database, now = Date.now()) {
  return db.batch([
    db.prepare('DELETE FROM practice_tutor_turns WHERE expires_at <= ?1').bind(now),
    db.prepare(`UPDATE practice_tutor_runs SET content = NULL WHERE content IS NOT NULL AND started_at <= ?1 - ${traceRetentionMs}`).bind(now),
    db.prepare(`DELETE FROM practice_tutor_runs AS run WHERE started_at <= ?1 - ${traceRetentionMs}
      AND NOT EXISTS (SELECT 1 FROM practice_tutor_turns turn WHERE turn.id = run.id)`).bind(now),
  ])
}
const scopeFilter = `t.user_id = ?1 AND t.attempt_id = ?2 AND t.question_id = ?3 AND t.locale = ?4
  AND t.scope = ?5 AND t.expires_at > ?6 AND ${access}`

interface StoredTurn {
  id: string
  conversationId: string
  position: number
  expiresAt: number
  context: string
}

export class PracticeTutorHistory {
  private readonly db: D1Database
  private readonly actor: string
  private readonly session: Promise<string>
  private readonly scope: Promise<string>
  readonly runId = crypto.randomUUID()
  private readonly startedAt = Date.now()
  private capture?: () => object
  private committed = false

  constructor(c: RequestContext, private readonly attemptId: string, private readonly questionId: string,
    private readonly locale: string, scope: unknown[]) {
    this.db = c.env.DB
    this.actor = c.get('actor').id
    this.session = digest(getCookie(c, SESSION_COOKIE)!)
    this.scope = digest(JSON.stringify(scope))
  }

  private async args() {
    return [this.actor, this.attemptId, this.questionId, this.locale, await this.scope, Date.now(), await this.session] as const
  }

  private async find(id?: string) {
    const latestConversation = `t.conversation_id = (SELECT root.id FROM practice_tutor_turns root
      WHERE (root.user_id, root.attempt_id, root.question_id, root.locale, root.scope) = (?1, ?2, ?3, ?4, ?5)
        AND root.position = 0 AND root.expires_at > ?6 ORDER BY root.created_at DESC, root.id DESC LIMIT 1)`
    return this.db.prepare(`SELECT t.id, t.conversation_id AS conversationId, t.position, t.expires_at AS expiresAt, t.context
      FROM practice_tutor_turns t WHERE ${scopeFilter} AND ${id ? 't.id = ?8' : latestConversation}
      ORDER BY t.position DESC LIMIT 1`).bind(...await this.args(), ...(id ? [id] : [])).first<StoredTurn>()
  }

  async read(accessible: (context: TutorContext) => Promise<boolean>) {
    const latest = await this.find()
    if (!latest || !await accessible(JSON.parse(latest.context))) return { turns: [] }
    const { results } = await this.db.prepare(`SELECT t.id, t.message, t.reply, t.reported_at AS reportedAt
      FROM practice_tutor_turns t WHERE ${scopeFilter} AND t.conversation_id = ?8 AND t.position <= ?9
      ORDER BY t.position`).bind(...await this.args(), latest.conversationId, latest.position)
      .all<{ id: string; message: string | null; reply: string; reportedAt: number | null }>()
    const turns: SavedPracticeTutorTurn[] = results.map(({ id, message, reply, reportedAt }) => ({
      message, reply: { ...JSON.parse(reply), turnId: id }, reported: reportedAt !== null,
    }))
    return { turns }
  }

  async history(followUp?: TutorFollowUp) {
    const parent = followUp && await this.find(followUp.turnId)
    if (followUp) {
      if (!parent || parent.position + 1 >= practiceTutorTurnLimit) return null
      const next = await this.db.prepare('SELECT 1 FROM practice_tutor_turns WHERE conversation_id = ? AND position = ?')
        .bind(parent.conversationId, parent.position + 1).first()
      if (next) return null
    }
    const previous = parent ? JSON.parse(parent.context) as TutorContext : emptyTutorContext
    return {
      previous,
      prompt: tutorPrompt(previous, followUp),
      record: async (reply: TutorReply, materials: MaterialVersion[], catalog: CatalogEvidence[]) => {
        const message = followUp?.message ?? null
        const context = nextTutorContext(previous, message, reply, materials, catalog)
        const turn = this.db.prepare(`INSERT INTO practice_tutor_turns
          (id, user_id, attempt_id, question_id, locale, scope, conversation_id, position, created_at, expires_at, message, reply, context)
          SELECT ?8, ?1, ?2, ?3, ?4, ?5, ?9, ?10, ?6, ?11, ?12, ?13, ?14
          WHERE ?11 > ?6 AND ${access}
          ON CONFLICT(conversation_id, position) DO NOTHING`)
          .bind(...await this.args(), this.runId, parent?.conversationId ?? this.runId, (parent?.position ?? -1) + 1,
            parent?.expiresAt ?? this.startedAt + conversationWindow, message, JSON.stringify(reply), JSON.stringify(context))
        const [result] = await this.db.batch([turn, this.finalize(200, true)])
        this.committed = result.meta.changes === 1
        return this.committed ? this.runId : null
      },
    }
  }

  async report(turnId: string, accessible: (context: TutorContext) => Promise<boolean>) {
    const turn = await this.find(turnId)
    if (!turn || !await accessible(JSON.parse(turn.context))) return false
    const result = await this.db.prepare(`UPDATE practice_tutor_turns AS t SET reported_at = COALESCE(reported_at, ?6)
      WHERE ${scopeFilter} AND t.id = ?8`).bind(...await this.args(), turnId).run()
    return result.meta.changes === 1
  }

  async start(capture: () => object) {
    await this.db.prepare(`INSERT INTO practice_tutor_runs (id, user_id, attempt_id, question_id, locale, started_at, trace)
      SELECT ?8, ?1, ?2, ?3, ?4, ?9, ?10 WHERE ${access}`)
      .bind(...await this.args(), this.runId, this.startedAt, JSON.stringify(capture())).run()
    this.capture = capture
  }

  private finalize(status: number, committed: boolean) {
    const { content, ...captured } = (this.capture?.() ?? {}) as Partial<TutorExecutionTrace>
    const trace = { ...captured, committed, elapsedMs: Date.now() - this.startedAt }
    return this.db.prepare(`UPDATE practice_tutor_runs SET status = ?1, trace = ?2, content = ${consentedContent('user_id', '?3')}
      WHERE id = ?4${committed ? ' AND changes() = 1' : ''}`)
      .bind(status, JSON.stringify(trace), storedContent(content), this.runId)
  }

  async finish(status: number) {
    if (this.capture && !this.committed) await this.finalize(status, false).run()
  }
}

const ownerAccess = liveAccount('?1', "actor.role = 'owner'", '?2')
const reportedTurns = `FROM practice_tutor_turns t JOIN practice_tutor_runs run ON t.id = run.id
  JOIN practice_answers p ON (p.user_id, p.attempt_id, p.question_id) = (t.user_id, t.attempt_id, t.question_id)
  JOIN catalog_releases r ON r.id = p.release_id JOIN collections c ON c.id = r.collection_id
  JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
  JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
  WHERE ${ownerAccess} AND t.reported_at IS NOT NULL AND t.expires_at > ?3 AND ${collectionAccess('t.user_id')}
    AND EXISTS (SELECT 1 FROM users actor WHERE actor.id = t.user_id AND actor.disabled_at IS NULL AND ${learningAccess('ai.practice_explain')})
    AND NOT EXISTS (SELECT 1 FROM json_each(t.context, '$.materials') v WHERE NOT EXISTS (
      SELECT 1 FROM study_materials m JOIN collections source ON source.id = m.collection_id
      WHERE m.id = json_extract(v.value, '$.id') AND m.published_revision = json_extract(v.value, '$.revision')
        AND source.archived_at IS NULL AND ${collectionAccess('t.user_id', 'source')}))
    AND NOT EXISTS (SELECT 1 FROM json_each(t.context, '$.catalog') e, json_each(e.value, '$.references') v WHERE NOT EXISTS (
      SELECT 1 FROM catalog_releases related JOIN collections source ON source.id = related.collection_id
      WHERE related.id = json_extract(v.value, '$.releaseId') AND source.archived_at IS NULL AND ${collectionAccess('t.user_id', 'source')}
        AND related.version = (SELECT MAX(version) FROM catalog_releases WHERE slug = related.slug AND locale = related.locale)
        AND EXISTS (SELECT 1 FROM users actor WHERE actor.id = t.user_id AND ${learningAccess('ai.explain')})))`

async function reviewer(c: RequestContext) {
  return [c.get('actor').id, await digest(getCookie(c, SESSION_COOKIE)!), Date.now()] as const
}

export async function practiceTutorReports(c: RequestContext, cursor: { time: number; id: string } | null) {
  const { results } = await c.env.DB.prepare(`SELECT t.id, t.locale, t.reported_at AS reportedAt, r.slug AS bankSlug ${reportedTurns}
    ${cursor ? 'AND (t.reported_at, t.id) < (?4, ?5)' : ''}
    ORDER BY t.reported_at DESC, t.id DESC LIMIT 21`)
    .bind(...await reviewer(c), ...(cursor ? [cursor.time, cursor.id] : []))
    .all<PracticeTutorReportSummary>()
  const last = results[19]
  return { reports: results.slice(0, 20), nextCursor: results.length > 20 ? `${last.reportedAt}:${last.id}` : null }
}

export async function reviewPracticeTutorReport(c: RequestContext, id: string): Promise<PracticeTutorReport | null> {
  const args = [...await reviewer(c), id] as const
  const scope = `${reportedTurns} AND t.id = ?4`
  const db = c.env.DB
  const [selection] = await db.batch([
    db.prepare(`SELECT t.id, t.locale, t.message, t.reply, t.reported_at AS reportedAt, q.stem, q.options,
      k.answer AS expectedAnswer, k.analysis AS referenceAnalysis, p.selected AS learnerAnswer, run.trace, run.status
      ${scope}`).bind(...args),
    db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, created_at)
      SELECT ?1, 'practice_tutor.report_read', ?4, ?3 WHERE EXISTS (SELECT 1 ${scope})`).bind(...args),
  ])
  const row = selection.results[0] as {
    id: string; locale: string; message: string | null; reply: string; reportedAt: number; stem: string; options: string;
    expectedAnswer: string; referenceAnalysis: string; learnerAnswer: string; trace: string; status: number | null
  } | undefined
  if (!row) return null
  const { reply, trace, options, ...report } = row
  const { explanation, citations, images } = JSON.parse(reply) as TutorReply
  return {
    ...report, options: JSON.parse(options) as string[],
    reply: { explanation, citations: citations?.map(({ href: _href, ...citation }) => citation), imageDescriptions: images?.map(image => image.alt ?? '') },
    trace: JSON.parse(trace) as object,
  }
}
