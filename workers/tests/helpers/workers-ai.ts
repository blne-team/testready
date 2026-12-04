import { env, WorkerEntrypoint } from 'cloudflare:workers'
import { type ChatRequest, completion, messageText, type Reply, systemPrompt } from './completion'

export const speechModel = '@cf/openai/whisper-large-v3-turbo'
export const transcript = 'How does the turns ratio change voltage?'
/** The free-text answer the Workers AI grader accepts for the generated short-answer question. */
export const acceptedShortAnswer = 'A complete path is needed.'

export interface WorkersAiCall {
  model: string
  inputs: any
}

type Script = (model: string, inputs: ChatRequest) => Reply | undefined | Promise<Reply | undefined>

const tutorLanguage = /^(?:Explain the study question|Explain this answered practice question|Tutor the learner) in ([^.]+)\./

/** Model output for the prompts the application sends when a test has not scripted a reply. */
function defaultReply(inputs: ChatRequest): Reply {
  const system = systemPrompt(inputs)
  if (system.startsWith('This is a connection test.')) return { content: 'READY' }
  if (system.startsWith('You are a strict but fair exam grader.')) {
    const { studentAnswer } = JSON.parse(messageText(inputs.messages[1]))
    return { content: JSON.stringify({ correct: studentAnswer === acceptedShortAnswer, feedback: 'Both describe a closed circuit.' }) }
  }
  const language = system.match(tutorLanguage)?.[1]
  if (language) {
    const { studyMaterials } = JSON.parse(messageText(inputs.messages[1]))
    if (studyMaterials?.length) return { content: `The passage supports this [[source:${studyMaterials[0].number}]].` }
    return { content: `Current follows a single path in a series circuit. ${language}` }
  }
  if (system.startsWith('Answer this staff test')) return { content: 'A previewed explanation.' }
  // Question generation: one question of each type, plus an invalid one the application must discard.
  const analysis = messageText(inputs.messages[1]).match(/Language: ([^\n]+)/)?.[1]
  return { content: JSON.stringify([
    { type: 'single_choice', stem: 'What is constant in a series circuit?', options: ['Current', 'Power'], answer: 'A', analysis },
    { type: 'single_choice', stem: 'Broken question', options: ['Only choice'], answer: 'D', analysis: '' },
    { type: 'multi_choice', stem: 'Which statements describe a series circuit?', options: ['One path', 'Two paths', 'Equal current'], answer: 'C,A', analysis: '' },
    { type: 'true_false', stem: 'A series circuit has parallel paths.', options: ['True', 'False'], answer: 'False', analysis: '' },
    { type: 'fill_blank', stem: 'The unit of resistance is the ___.', options: [], answer: 'ohm', analysis: '' },
    { type: 'short_answer', stem: 'Why must a circuit be closed?', options: [], answer: 'A closed path is needed.', analysis: '' },
  ]) }
}

/** Test-side control of the Workers AI double: the requests it received and scripted replies. */
class WorkersAi {
  calls: WorkersAiCall[] = []
  private scripts: Script[] = []
  private pendingChanges: Array<() => Promise<unknown>> = []

  reset() {
    this.calls = []
    this.scripts = []
    this.pendingChanges = []
  }

  /** Answers matching text-generation requests until the end of the test; the most recent script runs first. */
  script(script: Script) {
    this.scripts.unshift(script)
  }

  /** Runs `change` while the next model request, of any model, is in flight, as a concurrent request would. */
  duringNextInference(change: () => Promise<unknown>) {
    this.pendingChanges.push(change)
  }

  async answer(model: string, inputs: any): Promise<Reply | { text: string }> {
    this.calls.push({ model, inputs })
    await this.pendingChanges.shift()?.()
    if (model === speechModel) {
      const audio = atob(inputs.audio)
      if (!audio.startsWith('RIFF')) throw new Error('The recording is not a WAV file')
      return { text: transcript }
    }
    if (model !== env.AI_MODEL) throw new Error(`Unexpected model ${model}`)
    for (const script of this.scripts) {
      const reply = await script(model, inputs)
      if (reply) return reply
    }
    return defaultReply(inputs)
  }
}

export const workersAi = new WorkersAi()

/** Stands in for the Workers AI binding; the test Worker binds `AI` to this entrypoint. */
export class WorkersAiDouble extends WorkerEntrypoint<Cloudflare.Env> {
  async run(model: string, inputs: ChatRequest, options?: { returnRawResponse?: boolean }) {
    const reply = await workersAi.answer(model, inputs)
    if ('text' in reply) return reply
    if (options?.returnRawResponse) return completion(inputs, reply)
    return {
      response: reply.content ?? '',
      tool_calls: reply.tool_calls?.map(call => ({ name: call.function.name, arguments: JSON.parse(call.function.arguments) })),
    }
  }
}
