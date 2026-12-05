import type { z } from 'zod'
import { dayMs, type TutorModel } from '@testready/shared'
import type { Bindings, RequestContext } from '../platform/http'
import type { HostedModel, TextRequest } from './model'
import { HostedAiConfiguration } from './settings'

/**
 * The one way into a learner's assigned model. Every AI feature that runs on it (tutor runs, skill trials, generation,
 * short-answer grading, syllabus planning, lecture drafting, guide previews) goes through `learnerModel`, so each checks
 * the daily allowance and the burst limit the same way and counts its tokens toward the allowance.
 */

/** Why the learner's model cannot answer: the daily allowance is spent, the burst limit was hit, or no model is assigned. */
export type LearnerModelError = 'ai_daily_limit' | 'rate_limited' | 'ai_unavailable'
export const learnerModelErrorStatus = { ai_daily_limit: 429, rate_limited: 429, ai_unavailable: 503 } as const satisfies Record<LearnerModelError, number>

/** A single completion on the learner's model; each one counts its tokens in the learner's daily allowance. */
export interface LearnerCompletion {
  text(request: TextRequest): Promise<string>
  object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T>
}

/** The learner's model for one AI request. */
export interface LearnerModel extends LearnerCompletion {
  /** The model itself, for the tutor's agent loop, which counts its own usage and records it with `record`. */
  hosted: HostedModel
  /** Tokens left in the learner's allowance today; always positive. */
  remaining: number
  /** The profile and request settings, for run traces. */
  trace: HostedAiConfiguration['traceConfiguration']
  /** Adds tokens used outside `text` and `object` to the learner's count for today. */
  record(tokens: number): Promise<void>
}

/** The model the account's AI help runs on, as the session reports it, or null when it has none to run on. */
export async function tutorModelOf(c: RequestContext, userId: string): Promise<TutorModel | null> {
  const configuration = await HostedAiConfiguration.forLearner(c.env, userId)
  return configuration.available ? { acceptsImages: configuration.acceptsImages } : null
}

/** The UTC day the daily AI allowance counts in, as days since the Unix epoch. */
export const usageDay = (now = Date.now()) => Math.floor(now / dayMs)

/** Remaining tokens for the learner's UTC day. */
async function dailyBudget(db: D1Database, userId: string) {
  const row = await db.prepare(`SELECT (SELECT daily_tokens FROM hosted_ai_settings WHERE id = 1)
      - COALESCE((SELECT tokens FROM ai_daily_usage WHERE user_id = ?1 AND day = ?2), 0) AS remaining`)
    .bind(userId, usageDay()).first<{ remaining: number }>()
  return row!.remaining
}

/** Adds tokens to the account's count for today and forgets earlier days. */
async function recordDailyUsage(db: D1Database, userId: string, tokens: number) {
  if (!tokens) return
  const day = usageDay()
  await db.batch([
    db.prepare(`INSERT INTO ai_daily_usage (user_id, day, tokens) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1)
      ON CONFLICT(user_id, day) DO UPDATE SET tokens = tokens + excluded.tokens`).bind(userId, day, tokens),
    db.prepare('DELETE FROM ai_daily_usage WHERE user_id = ? AND day < ?').bind(userId, day),
  ])
}

/** The learner's assigned model, when the learner has allowance left today and is within the burst limit. */
export async function learnerModel(env: Bindings, userId: string): Promise<LearnerModel | { error: LearnerModelError }> {
  const remaining = await dailyBudget(env.DB, userId)
  if (remaining <= 0) return { error: 'ai_daily_limit' }
  const configuration = await HostedAiConfiguration.forLearner(env, userId)
  if (!configuration.available) return { error: 'ai_unavailable' }
  const { success } = await env.LEARNING_AI_LIMIT.limit({ key: userId })
  if (!success) return { error: 'rate_limited' }
  const connection = await configuration.connect()
  if (connection.error) return { error: 'ai_unavailable' }
  const record = (tokens: number) => recordDailyUsage(env.DB, userId, tokens)
  return {
    hosted: connection.model, remaining, trace: configuration.traceConfiguration, record,
    text: request => connection.complete.text(request, record),
    object: request => connection.complete.object(request, record),
  }
}

/** The signed-in account's model for a route, or the error response that says why it is unavailable. */
export async function routeCompletion(c: RequestContext): Promise<LearnerModel | { response: Response }> {
  const model = await learnerModel(c.env, c.get('actor').id)
  return 'error' in model ? { response: c.json({ error: model.error }, learnerModelErrorStatus[model.error]) } : model
}
