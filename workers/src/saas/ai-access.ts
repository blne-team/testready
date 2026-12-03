import { HostedAiConfiguration } from './ai-settings'
import type { Bindings } from './http'

export async function learningChat(env: Bindings, userId: string) {
  const configuration = await HostedAiConfiguration.forLearner(env, userId)
  if (!env.LEARNING_AI_LIMIT || !configuration.activeModel) return { error: 'ai_unavailable' } as const
  const { success } = await env.LEARNING_AI_LIMIT.limit({ key: userId })
  if (!success) return { error: 'rate_limited' } as const
  const { chat, tutor } = await configuration.connect()
  return chat ? { chat, tutor, traceConfiguration: configuration.traceConfiguration } as const : { error: 'ai_unavailable' } as const
}
