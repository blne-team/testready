import { aiUsageLimits } from '@testready/shared'
import type { Bindings } from '../platform/http'
import { HostedAiConfiguration } from './settings'

/** The learner's assigned model, after the per-account AI burst limit. */
export async function learnerModel(env: Bindings, userId: string) {
  const configuration = await HostedAiConfiguration.forLearner(env, userId)
  if (!env.LEARNING_AI_LIMIT || !configuration.activeModel) return { error: 'ai_unavailable' } as const
  const { success } = await env.LEARNING_AI_LIMIT.limit({ key: userId })
  if (!success) return { error: 'rate_limited' } as const
  const { model, complete } = await configuration.connect()
  return model ? { model, complete, traceConfiguration: configuration.traceConfiguration } as const : { error: 'ai_unavailable' } as const
}

const dayMs = 86_400_000
/** The UTC day the daily AI budget counts in, as days since the Unix epoch. */
export const usageDay = (now = Date.now()) => Math.floor(now / dayMs)

/** Whether the account has tutor tokens left today under the site's daily budget. */
export async function withinDailyBudget(db: D1Database, userId: string) {
  const row = await db.prepare(`SELECT COALESCE((SELECT tokens FROM ai_daily_usage WHERE user_id = ?1 AND day = ?2), 0)
      < COALESCE((SELECT daily_tokens FROM hosted_ai_settings WHERE id = 1), ?3) AS allowed`)
    .bind(userId, usageDay(), aiUsageLimits.defaultDailyTokens).first<{ allowed: number }>()
  return row?.allowed === 1
}

/** Adds a finished run's tokens to the account's count for today and forgets earlier days. */
export async function recordDailyUsage(db: D1Database, userId: string, tokens: number) {
  if (!tokens) return
  const day = usageDay()
  await db.batch([
    db.prepare(`INSERT INTO ai_daily_usage (user_id, day, tokens) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1)
      ON CONFLICT(user_id, day) DO UPDATE SET tokens = tokens + excluded.tokens`).bind(userId, day, tokens),
    db.prepare('DELETE FROM ai_daily_usage WHERE user_id = ? AND day < ?').bind(userId, day),
  ])
}
