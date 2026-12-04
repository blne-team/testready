import { tutorImageSource, type TutorImage, type TutorReply } from '../../../packages/shared/src/tutor-media'
import type { AIChatInput } from '../ai'
import { MAX_TOOL_CALLS_PER_ROUND, type ChatMessage, type ToolCall, type ToolDefinition } from '../types'

export interface TutorCompletionInput extends AIChatInput {
  image?: string
  tools?: ToolDefinition[]
  toolMessages?: TutorToolMessage[]
  observeAttempt?: (event: TutorProviderAttempt) => void
}

export interface TutorProviderAttempt {
  elapsedMs: number
  outcome: 'ok' | 'error'
  status?: number
  inputTokens?: number
  outputTokens?: number
}

export type TutorToolMessage = ChatMessage & {
  reasoning_content?: string
  reasoning_details?: unknown[]
}

export interface TutorCompletionRound {
  reply: TutorReply
  calls: ToolCall[]
  flatCalls: boolean
  providerReasoning?: Pick<TutorToolMessage, 'reasoning_content' | 'reasoning_details'>
}

export type TutorCompletion = (input: TutorCompletionInput) => Promise<TutorCompletionRound>

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function tutorTokenUsage(raw: unknown) {
  const result = record(raw)
  const usage = record(result?.usage ?? record(result?.response)?.usage)
  const input = usage?.prompt_tokens ?? usage?.input_tokens
  const output = usage?.completion_tokens ?? usage?.output_tokens
  return {
    inputTokens: typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 ? input : undefined,
    outputTokens: typeof output === 'number' && Number.isSafeInteger(output) && output >= 0 ? output : undefined,
  }
}

function codeFence(code: string, language: unknown) {
  const label = typeof language === 'string' && /^[\w+#.-]{1,25}$/.test(language) ? language : ''
  const length = (code.match(/~+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length + 1), 3)
  const fence = '~'.repeat(length)
  return `${fence}${label}\n${code}\n${fence}`
}

export function decodeTutorCompletion(raw: unknown): TutorCompletionRound {
  const result = record(raw)
  const choices = Array.isArray(result?.choices) ? result.choices : []
  const response = record(result?.response)
  const message = record(record(choices[0])?.message) ?? response ?? result
  const rawCalls = message?.tool_calls ?? result?.tool_calls
  const calls: ToolCall[] = []
  const usedIds = new Set<string>()
  let flatCalls = false
  if (Array.isArray(rawCalls)) {
    for (const rawCall of rawCalls.slice(0, MAX_TOOL_CALLS_PER_ROUND)) {
      const call = record(rawCall)
      const functionCall = record(call?.function) ?? call
      if (typeof functionCall?.name !== 'string' || !/^[\w-]{1,64}$/.test(functionCall.name)) continue
      const args = functionCall.arguments
      const rawArgs = typeof args === 'string' ? args : JSON.stringify(args ?? {})
      const id = typeof call?.id === 'string' && /^[\w-]{1,128}$/.test(call.id) ? call.id : `tutor_${calls.length}`
      if (usedIds.has(id)) continue
      usedIds.add(id)
      flatCalls ||= !call?.id && !call?.function
      calls.push({
        id,
        type: 'function',
        function: { name: functionCall.name, arguments: rawArgs.length <= 1500 ? rawArgs : '{}' },
      })
    }
  }

  const images: TutorImage[] = []
  function readImage(part: Record<string, unknown>) {
    if (images.length >= 4) return
    const url = record(part.image_url)
    const source = tutorImageSource(url?.url)
    if (!source || images.some(image => image.src === source.src)) return
    const alt = typeof part.alt === 'string' ? part.alt.trim().slice(0, 240) : undefined
    images.push({ ...source, alt })
  }

  const content = message?.content ?? message?.text ?? result?.response ?? raw
  if (Array.isArray(message?.images)) {
    for (const part of message.images) {
      const image = record(part)
      if (image) readImage(image)
    }
  }
  let explanation = ''
  if (typeof content === 'string') {
    explanation = content.trim()
  } else if (Array.isArray(content)) {
    const blocks: string[] = []
    for (const value of content) {
      const part = record(value)
      if (part?.type === 'text' && typeof part.text === 'string') blocks.push(part.text)
      if (part?.type === 'code' && typeof part.code === 'string') blocks.push(codeFence(part.code, part.language))
      if (part?.type === 'image_url') readImage(part)
    }
    explanation = blocks.join('\n\n').trim()
  }

  const providerReasoning = calls.length && message ? {
    ...(typeof message.reasoning_content === 'string' && { reasoning_content: message.reasoning_content }),
    ...(Array.isArray(message.reasoning_details) && { reasoning_details: message.reasoning_details }),
  } : undefined
  return { reply: { explanation, ...(images.length && { images }) }, calls, flatCalls, providerReasoning }
}
