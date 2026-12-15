import type { z } from 'zod'
import { dayMs, type AccountAiAllowance, type TutorModel } from '@testready/shared'
import { fail, type Bindings, type RequestContext } from '../platform/http'
import { groupSetting } from '../platform/group-settings'
import { quotaOf } from '../platform/quotas'
import { read, readAlone, type Read } from '../platform/reads'
import { withinAiBurst } from './burst'
import { approvedEndpoint, openCredential, sealedCredentialColumns, type SealedCredential } from './credentials'
import { hostedModel, profileModel, textCompletion, type CompletionAllowance, type HostedModel, type ProfileSettings, type TextRequest } from './model'

/**
 * The one way into a learner's assigned model. Every AI feature that runs on it (tutor runs of every kind, staff tutor
 * trials, question generation and written-answer grading) goes through `learnerModel`, so each checks the daily allowance
 * and the burst limit the same way, counts its tokens toward the allowance and leads its instructions with the site's
 * system prompt, read with the model.
 *
 * A learner's model and daily allowance come from one place: the learner group assignment with the lowest priority among
 * the learner's groups (ties broken by the lowest group id), else the site default. An allowance set on the account itself
 * comes before both. The allowance counts the tokens sent and received each UTC day; 0 means no tutor.
 */

/** SQL: `column` of the group assignment that gives account `account` (a SQL expression) its model and allowance, if any. */
const learnerRoute = (account: string, column: 'profile_id' | 'daily_tokens') => groupSetting('hosted_ai_group_routes', column, account)

const personalAllowance = (account: string) => `(SELECT daily_tokens FROM ai_account_allowances WHERE user_id = ${account})`

/** SQL: the daily tutor tokens of account `account`: its own allowance, else its group assignment's, else the site default. */
const dailyAllowance = (account: string) =>
  `COALESCE(${personalAllowance(account)}, ${learnerRoute(account, 'daily_tokens')}, (SELECT daily_tokens FROM hosted_ai_settings WHERE id = 1))`

/** SQL: the tokens account `account` has left on day `day` (both SQL expressions); the one check of the allowance. */
const remainingTokens = (account: string, day: string) =>
  `${dailyAllowance(account)} - COALESCE((SELECT tokens FROM ai_daily_usage WHERE user_id = ${account} AND day = ${day}), 0)`

/** SQL: account `account`'s allowance as Users shows it to AI configuration readers, an `AccountAiAllowance` in JSON. */
export const accountAllowance = (account: string) => `json_object('personal', ${personalAllowance(account)},
  'effective', ${dailyAllowance(account)},
  'source', CASE WHEN ${personalAllowance(account)} IS NOT NULL THEN 'account'
    WHEN ${learnerRoute(account, 'daily_tokens')} IS NOT NULL THEN 'group' ELSE 'site' END)`

/** The `accountAllowance` column of a row. */
export const accountAllowanceOf = (json: string) => JSON.parse(json) as AccountAiAllowance

/** Why the learner's model cannot answer: the daily allowance is spent, the burst limit was hit, or no model is assigned. */
export type LearnerModelError = 'ai_daily_limit' | 'rate_limited' | 'ai_unavailable'
export const learnerModelErrorStatus = { ai_daily_limit: 429, rate_limited: 429, ai_unavailable: 503 } as const satisfies Record<LearnerModelError, number>

/** The profile and request settings a run used, for its trace. */
type TraceConfiguration = Omit<ProfileSettings, 'credentialId' | 'endpoint'> & { profileId: string }

/** A single completion on the learner's model; each one counts its tokens in the learner's daily allowance. */
export interface LearnerCompletion {
  text(request: TextRequest): Promise<string>
  object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T>
}

/**
 * The learner's model for one AI request. `text` and `object` keep their output within the allowance left and record
 * their tokens, also when the completion fails.
 */
export interface LearnerModel extends LearnerCompletion, CompletionAllowance {
  /** The model itself, for the tutor's agent loop, which records each model request's tokens with `record`. */
  hosted: HostedModel
  /** Tokens left in the learner's allowance when the request started; always positive. */
  remaining: number
  /** The profile and request settings, for run traces. */
  trace: TraceConfiguration
  /** The site's system prompt, which `text` and `object` send first and the tutor's instructions begin with; empty for none. */
  systemPrompt: string
  /** The longest written answer the model grades for the learner: their quota (`LearnerQuotas.answerChars`). */
  answerChars: number
}

type LearnerProfile = ProfileSettings & SealedCredential & { profileId: string }
type LearnerRow = LearnerProfile | Record<keyof LearnerProfile, null>
type LearnerAi = { dailyTokens: number; remaining: number; systemPrompt: string; answerChars: number; profile: LearnerProfile | null }

/** The UTC day the daily AI allowance counts in, as days since the Unix epoch. */
const usageDay = () => Math.floor(Date.now() / dayMs)

/**
 * The read of account `account`'s model and allowance (`account` is a SQL expression over `args`): the profile it runs
 * on with its sealed key, the daily allowance and the tokens left of it today, the site's system prompt, and the longest
 * written answer it grades for the account.
 */
function learnerRead(account: string, args: readonly unknown[], env: Bindings): Read<LearnerAi> {
  const learner = '(SELECT id FROM learner)'
  return read(env.DB.prepare(`
    WITH learner(id) AS (SELECT ${account})
    SELECT p.id AS profileId, p.provider, p.model, p.max_tokens AS maxTokens, p.temperature, p.top_p AS topP,
      p.reasoning_effort AS reasoningEffort, p.timeout_seconds AS timeoutSeconds, p.retries, ${sealedCredentialColumns('c')},
      ${dailyAllowance(learner)} AS dailyTokens, ${remainingTokens(learner, '?')} AS remaining, s.system_prompt AS systemPrompt,
      ${quotaOf(learner, 'answerChars')} AS answerChars
    FROM hosted_ai_settings s
    LEFT JOIN hosted_ai_profiles p ON p.id = COALESCE(${learnerRoute(learner, 'profile_id')}, s.active_profile)
    LEFT JOIN ai_credentials c ON c.id = p.credential_id
    WHERE s.id = 1
  `).bind(...args, usageDay()), ([row]: (LearnerRow & Omit<LearnerAi, 'profile'>)[]) => {
    const { dailyTokens, remaining, systemPrompt, answerChars, ...profile } = row!
    return { dailyTokens, remaining, systemPrompt, answerChars, profile: profile.profileId === null ? null : profile as LearnerProfile }
  })
}

/** The learner's profile when it gives the learner a tutor: pi lists its model, its endpoint is approved and the allowance is above 0. */
function tutorProfile(env: Bindings, { profile, dailyTokens }: LearnerAi) {
  return profile && dailyTokens > 0 && profileModel(profile) && approvedEndpoint(env, profile) ? profile : null
}

/**
 * The read of the model account `account`'s AI help runs on (a SQL expression over `args`), as the session reports it, or
 * null when it has none to run on.
 */
export function tutorModelRead(env: Bindings, account: string, args: readonly unknown[]): Read<TutorModel | null> {
  const learner = learnerRead(account, args, env)
  return read(learner.statement, rows => {
    const profile = tutorProfile(env, learner.value(rows))
    return profile && { acceptsImages: profileModel(profile)!.input.includes('image') }
  })
}

/** Adds tokens to the account's count for today, forgets earlier days, and returns the tokens left today. */
async function recordDailyUsage(db: D1Database, userId: string, tokens: number) {
  const day = usageDay()
  const [, , left] = await db.batch<{ remaining: number }>([
    db.prepare(`INSERT INTO ai_daily_usage (user_id, day, tokens) SELECT ?1, ?2, ?3 WHERE ?3 > 0 AND EXISTS (SELECT 1 FROM users WHERE id = ?1)
      ON CONFLICT(user_id, day) DO UPDATE SET tokens = tokens + excluded.tokens`).bind(userId, day, tokens),
    db.prepare('DELETE FROM ai_daily_usage WHERE user_id = ? AND day < ?').bind(userId, day),
    db.prepare(`SELECT ${remainingTokens('?1', '?2')} AS remaining`).bind(userId, day),
  ])
  return left!.results[0]!.remaining
}

/**
 * The daily allowance of account `userId` for AI requests that run on no text model (transcription): the tokens it has
 * left today and `record`, which counts tokens toward them, or `ai_daily_limit` when none are left. It is the allowance the
 * learner's model counts against, whatever model the learner has.
 */
export async function mediaAllowance(env: Bindings, userId: string): Promise<CompletionAllowance | 'ai_daily_limit'> {
  const remaining = await env.DB.prepare(`SELECT ${remainingTokens('?1', '?2')} AS remaining`).bind(userId, usageDay()).first<number>('remaining')
  return remaining !== null && remaining > 0 ? { remaining, record: (tokens: number) => recordDailyUsage(env.DB, userId, tokens) } : 'ai_daily_limit'
}

/** The learner's assigned model, when the learner has allowance left today and is within the burst limit. */
export async function learnerModel(env: Bindings, userId: string): Promise<LearnerModel | { error: LearnerModelError }> {
  const ai = await readAlone(learnerRead('?', [userId], env))
  const profile = tutorProfile(env, ai)
  if (!profile) return { error: 'ai_unavailable' }
  if (ai.remaining <= 0) return { error: 'ai_daily_limit' }
  if (!await withinAiBurst(env, userId)) return { error: 'rate_limited' }
  const { profileId, credentialId: _credential, endpoint: _endpoint, sealedKey: _key, ...settings } = profile
  const model = hostedModel(profileModel(profile)!, profile, await openCredential(env, profile))
  const allowance = { remaining: ai.remaining, record: (tokens: number) => recordDailyUsage(env.DB, userId, tokens) }
  const { systemPrompt, answerChars } = ai
  return { ...allowance, ...textCompletion(model, { allowance, systemPrompt }), hosted: model, trace: { profileId, ...settings }, systemPrompt, answerChars }
}

/** The signed-in account's model for a route, or the error response that says why it is unavailable. */
export async function routeCompletion(c: RequestContext): Promise<LearnerModel | { response: Response }> {
  const model = await learnerModel(c.env, c.get('actor').id)
  return 'error' in model ? { response: fail(c, model.error, learnerModelErrorStatus[model.error]) } : model
}
