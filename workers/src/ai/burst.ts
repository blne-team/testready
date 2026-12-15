import type { Bindings } from '../platform/http'

const admitted = Symbol('AI request admitted')
export type AiAdmission = typeof admitted

/**
 * Whether account `account` is within the per-account burst limit on AI requests (`LEARNING_AI_LIMIT`), counting this
 * request: every AI request an account makes, of any kind (tutor turns, grading, generation, speech, images, narration
 * and provider tests), counts under the one key, the account's id.
 */
export async function withinAiBurst(env: Bindings, account: string): Promise<AiAdmission | null> {
  return (await env.LEARNING_AI_LIMIT.limit({ key: account })).success ? admitted : null
}
