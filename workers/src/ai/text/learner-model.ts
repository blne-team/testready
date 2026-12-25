import type { z } from 'zod'
import type { TutorModel } from '@testready/shared'
import type { Scope } from '../../access/access'
import { me, withMe } from '../../access/repository'
import { fail, type Bindings, type RequestContext } from '../../platform/web/http'
import { groupSetting } from '../../platform/storage/group-settings'
import { quotaOf } from '../../platform/storage/quotas'
import { read, readAlone, type Read } from '../../platform/storage/reads'
import { dailyAllowance, recordUsage, remainingTokens, usageDay } from './allowance'
import { withinAiBurst } from './burst'
import { approvedEndpoint, openCredential, sealedCredentialColumns, type SealedCredential } from './credentials'
import { hostedModel, profileModel, textCompletion, type CompletionAllowance, type HostedModel, type ProfileSettings, type TextRequest } from './model'

/**
 * The one way into the model a member's AI help runs on. Every feature that uses it (tutor runs of every kind, staff tutor
 * trials, and the grading of written answers) goes through `learnerModel`, so each checks the daily
 * allowance and the burst limit the same way, counts its tokens and leads its instructions with the organization's system
 * prompt.
 *
 * The model is that of the member's group with the lowest priority among those with an assignment (`groupSetting`), else
 * the organization's default.
 */

/** Why the model cannot answer: the daily allowance is spent, the burst limit was hit, or the member has no model. */
export type LearnerModelError = 'ai_daily_limit' | 'rate_limited' | 'ai_unavailable'
export const learnerModelErrorStatus = { ai_daily_limit: 429, rate_limited: 429, ai_unavailable: 503 } as const satisfies Record<LearnerModelError, number>

/** The profile and request settings a run used, for its trace. */
type TraceConfiguration = Omit<ProfileSettings, 'credentialId' | 'endpoint'> & { profileId: string }

/** A single completion on the member's model; each one counts its tokens in their daily allowance. */
interface LearnerCompletion {
  text(request: TextRequest): Promise<string>
  object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T>
}

/**
 * The member's model for one AI request. `text` and `object` keep their output within the allowance left and record
 * their tokens, also when the completion fails.
 */
export interface LearnerModel extends LearnerCompletion, CompletionAllowance {
  /** The model itself, for the tutor's agent loop, which records each model request's tokens with `record`. */
  hosted: HostedModel
  /** Tokens left in the allowance when the request started; always positive. */
  remaining: number
  /** The profile and request settings, for run traces. */
  trace: TraceConfiguration
  /** The organization's system prompt, which `text` and `object` send first and the tutor's instructions begin with; empty for none. */
  systemPrompt: string
  /** The longest written answer the model grades for the member: their quota (`LearnerQuotas.answerChars`). */
  answerChars: number
}

type MemberProfile = ProfileSettings & SealedCredential & { profileId: string }
type MemberAi = { member: string; dailyTokens: number; remaining: number; systemPrompt: string; answerChars: number; profile: MemberProfile | null }

/** The read of the model and allowance of the member behind the session, with the model's sealed key; null when they are nobody's here. */
function memberRead({ db, organization, session }: Scope): Read<MemberAi | null> {
  return read(db.prepare(`${withMe}
    SELECT acting.id AS member, p.id AS profileId, p.provider, p.model, p.max_tokens AS maxTokens, p.temperature, p.top_p AS topP,
      p.reasoning_effort AS reasoningEffort, p.timeout_seconds AS timeoutSeconds, p.retries, ${sealedCredentialColumns('c')},
      ${dailyAllowance(me)} AS dailyTokens, ${remainingTokens(me, '?3')} AS remaining, s.system_prompt AS systemPrompt, ${quotaOf(me, 'answerChars')} AS answerChars
    FROM acting JOIN ai_settings s ON s.organization_id = ?1
    LEFT JOIN ai_profiles p ON p.organization_id = ?1 AND p.id = IFNULL(${groupSetting('ai_group_assignments', 'profile_id', me)}, s.default_profile)
    LEFT JOIN ai_credentials c ON c.organization_id = ?1 AND c.id = p.credential_id
    WHERE acting.id IS NOT NULL`).bind(organization, session, usageDay()),
  ([row]: ((MemberProfile | Record<keyof MemberProfile, null>) & Omit<MemberAi, 'profile'>)[]) => {
    if (!row) return null
    const { member, dailyTokens, remaining, systemPrompt, answerChars, ...profile } = row
    return { member, dailyTokens, remaining, systemPrompt, answerChars, profile: profile.profileId === null ? null : profile as MemberProfile }
  })
}

/** The member's profile when it can run for them: pi lists its model, its endpoint is approved and the allowance is above 0. */
const runningProfile = (env: Bindings, ai: MemberAi | null) =>
  ai?.profile && ai.dailyTokens > 0 && profileModel(ai.profile) && approvedEndpoint(env, ai.profile) ? ai.profile : null

/** The read of what the member's AI help runs on, as their session reports it, or null when it has nothing to run on. */
export function tutorModelRead(env: Bindings, scope: Scope): Read<TutorModel | null> {
  const member = memberRead(scope)
  return read(member.statement, rows => {
    const profile = runningProfile(env, member.value(rows))
    return profile && { acceptsImages: profileModel(profile)!.input.includes('image') }
  })
}

/** The model of the member behind the session, when they have allowance left today and are within the burst limit. */
export async function learnerModel(env: Bindings, scope: Scope): Promise<LearnerModel | { error: LearnerModelError }> {
  const ai = await readAlone(memberRead(scope))
  const profile = runningProfile(env, ai)
  if (!ai || !profile) return { error: 'ai_unavailable' }
  if (ai.remaining <= 0) return { error: 'ai_daily_limit' }
  if (!await withinAiBurst(env, ai.member)) return { error: 'rate_limited' }
  const { profileId, organization: _organization, credentialId: _credential, endpoint: _endpoint, sealedKey: _key, ...settings } = profile
  const model = hostedModel(profileModel(profile)!, profile, await openCredential(env, profile))
  const allowance = { remaining: ai.remaining, record: recordUsage(scope, ai.member) }
  const { systemPrompt, answerChars } = ai
  return { ...allowance, ...textCompletion(model, { allowance, systemPrompt }), hosted: model, trace: { profileId, ...settings }, systemPrompt, answerChars }
}

/** The model of the member who made the request, or the error response that says why it is unavailable. */
export async function routeCompletion(c: RequestContext): Promise<LearnerModel | { response: Response }> {
  const model = await learnerModel(c.env, c.get('scope'))
  return 'error' in model ? { response: fail(c, model.error, learnerModelErrorStatus[model.error]) } : model
}
