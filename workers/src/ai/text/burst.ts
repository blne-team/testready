import { memberOf } from '../../access/access'
import type { Bindings, RequestContext } from '../../platform/web/http'

const admitted = Symbol('AI request admitted')
export type AiAdmission = typeof admitted

/**
 * Whether member `member` is within the burst limit on AI requests (`LEARNING_AI_LIMIT`), counting this request: every AI
 * request a member makes, of any kind (tutor turns, grading, generation, speech, images, narration and provider tests),
 * counts under the one key.
 */
export async function withinAiBurst(env: Bindings, member: string): Promise<AiAdmission | null> {
  return (await env.LEARNING_AI_LIMIT.limit({ key: member })).success ? admitted : null
}

/** `withinAiBurst` for the member who made the request. */
export const admitRequest = async (c: RequestContext) => withinAiBurst(c.env, await memberOf(c.get('scope')) ?? '')
