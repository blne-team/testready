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
