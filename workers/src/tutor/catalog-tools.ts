/**
 * What the tutor's catalog and mistakes tools read, for the learner asking: related published practice questions, which
 * the turn rests on as its catalog evidence, and the learner's own open mistakes, which the run checks are still theirs
 * and unchanged before it releases the reply.
 */

import { canLearn, itemText, responseText, solutionText, tutorLimits, type QuestionMatch } from '@testready/shared'
import { answerKeyFor, lessonItems, openMistakeOf, openMistakes, type OpenMistakeRow } from '../catalog/unmoved-attempts'
import { visibleQuestion } from '../catalog/repository'
import { findQuestions, type CatalogReference } from '../catalog/search'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'

/** A catalog search the tutor ran, with the questions it returned. */
export type CatalogEvidence = { query: string; references: CatalogReference[] }

/** Digest of tool results the reply relied on, compared again before the reply is released. */
const rowsDigest = (rows: unknown[]) => digest(JSON.stringify(rows))

/**
 * An open mistake as the tutor reads it: where it is from (a lesson question's lecture, or a practice set), the question
 * as the learner saw it and their latest answer. A practice set question's correct answer and explanation come only
 * with the answers grant (`answerKeyFor`). A lesson question's never do: it is open, so the learner has not answered it
 * correctly (`answered: false`), and the tutor does not answer a lesson's question for them (design/learning.md §7).
 */
type Mistake = ({ lecture: string; answered: false } | { practiceSet: string }) & {
  question: string; imageDescription?: string; learnerAnswer: string; correctAnswer?: string; explanation?: string
}
/** An item the tutor read a mistake on, as the learner's mistakes know it. */
type MistakeKey = { set: string | null; lecture: string | null; question: string }

/**
 * Defines `open_mistakes`: the learner ?1's open mistakes (`openMistakes`), signed in with session ?2, wherever they still
 * reach the item through a collection's audience: the question stops of the published lectures they read, and the
 * questions of the latest release of each practice set they practise.
 */
const reachedMistakes = `WITH reached_items AS (
  ${lessonItems('TRUE', 'audience')}
  UNION ALL
  SELECT NULL, 'practice', r.title, r.id, NULL, NULL, q.id, r.slug, q.position, NULL, NULL
  FROM catalog_releases r JOIN collections c ON c.id = r.collection_id JOIN catalog_questions q ON q.release_id = r.id
  WHERE ${visibleQuestion('?1', 'r', 'c', 'audience')} AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}
), open_mistakes AS (${openMistakes('reached_items', `CASE WHEN li.release_id IS NOT NULL THEN ${answerKeyFor('?1', '?2', 'li')} END`)})`

/** Each open mistake of `rows` the tutor reads, with the item it is on. */
const readMistakes = (rows: OpenMistakeRow[]) => rows.flatMap(row => {
  const open = openMistakeOf(row)
  if (!open) return []
  const { question, response, key } = open
  const mistake: Mistake = {
    ...row.source === 'practice' ? { practiceSet: row.title } : { lecture: row.title, answered: false as const },
    question: itemText(question.item), ...question.image && { imageDescription: question.image.description },
    learnerAnswer: responseText(question.item, response),
    ...key && { correctAnswer: solutionText(key) },
    ...key?.explanation && { explanation: key.explanation.slice(0, tutorLimits.mistakeExplanationChars) },
  }
  return [{ key: { set: row.slug, lecture: row.lecture_id, question: row.id } satisfies MistakeKey, mistake }]
})

/**
 * The learner's open mistakes for the tutor, across lessons and practice sets, most recent first: at most
 * `tutorLimits.mistakes`, as their latest answers left them.
 */
export function tutorMistakes(c: RequestContext) {
  const actor = c.get('actor')
  if (!canLearn(actor, 'learning.read') && !canLearn(actor, 'practice.read')) return undefined
  const session = sessionDigest(c)
  /** The run reads the mistakes once; later lookups return the same ones, so the one read is what is rechecked. */
  let read: Promise<{ keys: MistakeKey[]; mistakes: Mistake[]; hash: string }> | undefined
  async function readRecord() {
    const { results } = await c.env.DB.prepare(`${reachedMistakes}
      SELECT li.* FROM open_mistakes li ORDER BY json_extract(li.latest, '$.order') DESC LIMIT ?3`)
      .bind(actor.id, await session, tutorLimits.mistakes).all<OpenMistakeRow>()
    const entries = readMistakes(results)
    const mistakes = entries.map(entry => entry.mistake)
    return { keys: entries.map(entry => entry.key), mistakes, hash: await rowsDigest(mistakes) }
  }
  return {
    async lookup() {
      read ??= readRecord()
      return (await read).mistakes
    },
    /** Whether the mistakes the tutor read are still the learner's, still open, unchanged and within their reach. */
    async stillAccessible() {
      const record = await read
      if (!record?.keys.length) return true
      const { results } = await c.env.DB.prepare(`${reachedMistakes}
        SELECT li.* FROM open_mistakes li JOIN json_each(?3) k ON json_extract(k.value, '$.set') IS li.slug
          AND json_extract(k.value, '$.lecture') IS li.lecture_id AND json_extract(k.value, '$.question') = li.question_id
        ORDER BY k.key`).bind(actor.id, await session, JSON.stringify(record.keys)).all<OpenMistakeRow>()
      const entries = readMistakes(results)
      return entries.length === record.keys.length && await rowsDigest(entries.map(entry => entry.mistake)) === record.hash
    },
  }
}

/** The tutor's catalog search for the learner asking: related published questions, with the references each search returned. */
export function tutorCatalog(c: RequestContext) {
  const recorded = new Map<string, Promise<QuestionMatch[]>>()
  const references = new Map<string, CatalogReference[]>()
  return {
    lookup(query: string) {
      const existing = recorded.get(query)
      if (existing) return existing
      const matches = findQuestions(c, query, tutorLimits.searchQuestions, 'ai.explain', refs => references.set(query, refs))
      recorded.set(query, matches)
      return matches
    },
    /** Each search the run made, with the questions it returned, which the turn rests on. */
    async evidence(): Promise<CatalogEvidence[]> {
      await Promise.all(recorded.values())
      return [...recorded.keys()].map(query => ({ query, references: references.get(query) ?? [] }))
    },
    references: () => [...references.values()].flat(),
  }
}
