import { setTimeout } from 'node:timers/promises'
import { hostedAiProviders } from '@testready/shared'
import { completion, messageText, toolCall, toolResults, type ChatRequest } from '../workers/tests/helpers/completion.ts'
import { drafted } from './drafted.ts'

/** A provider of models for the journeys, at an address the network does not have: the local site asks it here (`--outbound`). */
export const provider = {
  provider: 'openai-compatible', address: 'https://models.example/v1', key: 'journey-provider-key',
  models: Array.from({ length: 40 }, (_, index) => `maker-${index % 4}/model-${index + 1}`).concat('northern/large-teacher'),
} as const
/** The organization's own model, which reads pictures, and who writes down what people say. Both take the same key. */
export const seeing = { provider: 'nvidia', address: hostedAiProviders.nvidia.baseURL, key: provider.key, models: ['nvidia/nemotron-3.5-super-vl-120b-a12b'] } as const
export const hearing = { provider: 'fish-audio', address: hostedAiProviders['fish-audio'].baseURL, key: provider.key, model: 'transcribe-1' } as const
/** A question it takes a while to answer. */
export const slowly = 'Take your time.'
/** What it hears, whatever is said. */
export const heard = 'Why does current need a way back?'
/** What it finds wrong with an answer that does not say it. */
export const wanted = 'closed path'

/** @internal The local site loads it by its file's name. */
export default async function answer(request: Request): Promise<Response | undefined> {
  if (![provider, seeing, hearing].some(({ address }) => request.url.startsWith(address))) return
  if (request.headers.get('authorization') !== `Bearer ${provider.key}`) return Response.json({ error: { message: 'Invalid key' } }, { status: 401 })
  if (request.url.endsWith('/models')) return Response.json({ data: provider.models.map(id => ({ id })) })
  if (request.url === `${hearing.address}/asr`) return Response.json({ text: heard, duration: 1, segments: [] })
  const asked = await request.json() as ChatRequest
  const system = messageText(asked.messages[0])
  if (system.startsWith('This is a connection test.')) return completion(asked, { tool_calls: [toolCall('ready', 'submit_result', { status: 'READY' })] })
  // The assistant, in each of its jobs: it says what it was told of the page, so that a journey can check it.
  const asking = asked.messages.findLastIndex(message => message.role === 'user' && messageText(message).startsWith('<page>'))
  const said = asked.messages[asking] ?? asked.messages.findLast(message => message.role === 'user')
  const told = messageText(said)
  const page = /<page>\n(.*)\n<\/page>/.exec(told)?.[1]
  if (page) {
    // Long enough for someone to close the page meanwhile.
    if (told.endsWith(slowly)) await setTimeout(5000)
    if (Array.isArray(said?.content) && said.content.some(part => part.image_url)) return completion(asked, { content: 'I see the picture you show me.' })
    const answers = [...toolResults(asked.messages.slice(asking)).values()]
    const looked = answers.length > 0
    if (system.includes('this teacher\'s assistant') || system.includes('run their organization')) {
      const next = drafted(told, JSON.parse(page), answers)
      return completion(asked, typeof next === 'string' ? { content: next } : { tool_calls: [toolCall(`step-${answers.length}`, ...next)] })
    }
    if (system.includes('find their way') && !looked) return completion(asked, { content: 'One moment.', tool_calls: [toolCall('look', 'my_learning')] })
    const { lecture, question, right, step } = JSON.parse(page) as { lecture?: string; question?: string; right?: boolean; step?: number }
    const pointed = /<points_at>\n(.*)\n<\/points_at>/.exec(told)?.[1]

    return completion(asked, { content: lecture ? `You are at step ${step} of **${lecture}**${pointed ? `, and point at “${pointed}”` : ''}.` : question ? right === false ? 'A guess is a start. What does each choice claim?' : 'Here is a hint, and no answer.' : 'Go on with your lecture first.' })
  }
  const { studentAnswer } = JSON.parse(messageText(asked.messages[1])) as { studentAnswer: string }
  const correct = studentAnswer.includes(wanted)
  return completion(asked, { tool_calls: [toolCall('verdict', 'submit_result', { correct, feedback: correct ? 'You said why current needs a way back.' : `It does not mention a ${wanted}.` })] })
}
