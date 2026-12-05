import { pageLimits, type PracticeTutorReport, type PracticeTutorReportSummary, type TutorReply } from '@testready/shared'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { pageOf, type RequestContext } from '../platform/http'
import { cursorOf, type KeysetCursor } from '../platform/request'
import { auditStatement } from '../platform/audit'
import { visibleQuestion } from '../catalog/repository'
import { sessionDigest } from '../platform/identity'

/**
 * Practice Tutor replies that learners shared with the site owner, as the owner reviews them: only while the learner
 * can still open the question and every source the conversation relied on. Reading one is audited.
 */
const ownerAccess = liveAccount('?1', "actor.role = 'owner'", '?2')
const reportedTurns = `FROM tutor_turns t JOIN tutor_runs run ON t.id = run.id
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
      WHERE related.id = json_extract(v.value, '$.releaseId') AND ${visibleQuestion('t.user_id', 'related', 'source')}
        AND EXISTS (SELECT 1 FROM users actor WHERE actor.id = t.user_id AND ${learningAccess('ai.explain')})))`

async function reviewer(c: RequestContext) {
  return [c.get('actor').id, await sessionDigest(c), Date.now()] as const
}

export async function practiceTutorReports(c: RequestContext, cursor: KeysetCursor | null) {
  const { results } = await c.env.DB.prepare(`SELECT t.id, run.locale, t.reported_at AS reportedAt, r.slug AS bankSlug ${reportedTurns}
    ${cursor ? 'AND (t.reported_at, t.id) < (?4, ?5)' : ''}
    ORDER BY t.reported_at DESC, t.id DESC LIMIT ${pageLimits.tutorReports + 1}`)
    .bind(...await reviewer(c), ...(cursor ? [cursor.time, cursor.id] : []))
    .all<PracticeTutorReportSummary>()
  const { page, last } = pageOf(results, pageLimits.tutorReports)
  return { reports: page, nextCursor: last ? cursorOf(last.reportedAt, last.id) : null }
}

export async function reviewPracticeTutorReport(c: RequestContext, id: string): Promise<PracticeTutorReport | null> {
  const args = [...await reviewer(c), id] as const
  const scope = `${reportedTurns} AND t.id = ?4`
  const db = c.env.DB
  const [selection] = await db.batch([
    db.prepare(`SELECT t.id, run.locale, t.message, t.reply, t.reported_at AS reportedAt, q.stem, q.options,
      k.answer AS expectedAnswer, k.analysis AS referenceAnalysis, p.selected AS learnerAnswer, run.trace, run.status
      ${scope}`).bind(...args),
    auditStatement(db, { actor: args[0], session: args[1], action: 'practice_tutor.report_read', target: id },
      { sql: `EXISTS (SELECT 1 ${scope})`, args }),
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
