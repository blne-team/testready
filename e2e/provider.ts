import { completion, messageText, toolCall, type ChatRequest } from '../workers/tests/helpers/completion.ts'

/** A provider of models for the journeys, at an address the network does not have: the local site asks it here (`--outbound`). */
export const provider = {
  address: 'https://models.example/v1', key: 'journey-provider-key',
  models: Array.from({ length: 40 }, (_, index) => `maker-${index % 4}/model-${index + 1}`).concat('northern/large-teacher'),
}
/** What it finds wrong with an answer that does not say it. */
export const wanted = 'closed path'

/** @internal The local site loads it by its file's name. */
export default async function answer(request: Request): Promise<Response | undefined> {
  if (!request.url.startsWith(provider.address)) return
  if (request.headers.get('authorization') !== `Bearer ${provider.key}`) return Response.json({ error: { message: 'Invalid key' } }, { status: 401 })
  if (request.url.endsWith('/models')) return Response.json({ data: provider.models.map(id => ({ id })) })
  const asked = await request.json() as ChatRequest
  const system = messageText(asked.messages[0])
  if (system.startsWith('This is a connection test.')) return completion(asked, { tool_calls: [toolCall('ready', 'submit_result', { status: 'READY' })] })
  const { studentAnswer } = JSON.parse(messageText(asked.messages[1])) as { studentAnswer: string }
  const correct = studentAnswer.includes(wanted)
  return completion(asked, { tool_calls: [toolCall('verdict', 'submit_result', { correct, feedback: correct ? 'You said why current needs a way back.' : `It does not mention a ${wanted}.` })] })
}
