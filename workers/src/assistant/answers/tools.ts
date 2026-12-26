import type { AgentTool as PiTool } from '@earendil-works/pi-agent-core'
import { assistantLimits, type AssistantChange, type Permission } from '@testready/shared'
import { z } from 'zod'
import { tool, type AgentTool, type ToolContext } from '../../mcp/tools/tool'
import { tools as sharedTools } from '../../mcp/tools/tools'
import { toBase64 } from '../../platform/crypto/digest'
import { idField, validationMessages } from '../../platform/web/request'
import type { AssistantChanges } from '../conversations/changes'

/**
 * What the assistant can do: the tools connected agents have (`mcp/tools/tools.ts`), called in the person's own session, and
 * those below, which are about the person's own learning. A draft is changed at once and can be undone; what others would see
 * is only proposed (`changes.ts`).
 */

const schemaOf = (input: z.ZodType) => z.toJSONSchema(input, { target: 'draft-7', io: 'input' })
const operations = {
  add: (a: number, b: number) => a + b, subtract: (a: number, b: number) => a - b, multiply: (a: number, b: number) => a * b,
  divide: (a: number, b: number) => a / b, power: (a: number, b: number) => a ** b,
}
const calculate = z.object({ operation: z.enum(Object.keys(operations) as [keyof typeof operations]), left: z.number(), right: z.number() })
const answer = (value: string, isError = false) => ({ content: [{ type: 'text' as const, text: value }], details: {}, isError })
export const calculateTool: PiTool = {
  name: 'calculate', label: 'calculate', description: 'Computes one step of arithmetic on two numbers, in this order. Power with 0.5 is a square root.', parameters: schemaOf(calculate),
  async execute(_id, args) {
    const { operation, left, right } = calculate.parse(args)
    const value = operations[operation](left, right)
    return Number.isFinite(value) ? answer(JSON.stringify({ value })) : answer(JSON.stringify({ error: 'The result is undefined or too large.' }), true)
  },
}

/** Loads one of the organization's ways of teaching. */
export const skillTool = (skills: readonly { name: string; instructions: string }[]): PiTool => ({
  name: 'use_skill', label: 'use_skill', description: 'Loads a way of teaching, to follow in this answer.', parameters: schemaOf(z.object({ name: z.enum(skills.map(({ name }) => name) as [string]) })),
  async execute(_id, args) {
    const { instructions } = skills.find(({ name }) => name === (args as { name: string }).name)!
    return { content: [{ type: 'text', text: instructions }], details: {} }
  },
})

const own: AgentTool[] = [
  tool({
    name: 'my_learning',
    description: 'How the person stands: the lectures they have under way and can go on with, their exams, and the learnings where they have mistakes to retry.',
    input: z.object({}),
    // The week it also counts begins when the person's day did, which nothing here needs to know exactly.
    request: () => ({ method: 'GET', path: `/home?today=${Date.now()}` }),
  }),
  tool({
    name: 'my_mistakes',
    description: 'The questions of a learning the person last answered wrongly, latest first, with their answer and, where they may see it, the solution.',
    input: z.object({ learningId: idField }), request: ({ learningId }) => ({ method: 'GET', path: `/learnings/${learningId}/mistakes` }),
  }),
]

/** The tools for someone who holds `held` somewhere, and whose model reads pictures when it `sees`. */
const offeredTo = (held: readonly Permission[], sees = false) => (entry: AgentTool) => !entry.outside && (sees || !entry.picture) && (!entry.needs || entry.needs.some(permission => held.includes(permission)))
/** Whether someone who holds `held` can have it change anything. */
export const changesSomething = (held: readonly Permission[]) => sharedTools(true).some(entry => entry.changes && offeredTo(held)(entry))
/** Carries out what was proposed with tool `name`. */
export const runShared = (context: ToolContext, name: string, input: Record<string, unknown>) => sharedTools(true).find(entry => entry.name === name)!.run(input, context)

/**
 * The tools of one run, for someone who holds `held` somewhere; its model `sees` pictures or does not. `read` hears each answer as the model gets it, and
 * `opened` what it opened, which the reply then rests on.
 */
export function assistantTools(context: ToolContext, held: readonly Permission[], { run, sees, changes, changed, read, opened }: {
  run: string; sees: boolean; changes: AssistantChanges; changed: (change: AssistantChange) => void; read: (text: string) => void; opened: (id: string) => void
}): PiTool[] {
  const offered = [...own, ...sharedTools(true).filter(offeredTo(held, sees))]
  return [
    ...offered.map((entry): PiTool => ({
      name: entry.name, label: entry.name, description: entry.description, parameters: schemaOf(entry.input),
      async execute(_id, args) {
        // pi has checked the call against the tool's form; its own rules, such as those of an id, are checked here.
        const input = entry.input.safeParse(args)
        if (!input.success) return answer(JSON.stringify({ error: 'invalid_request', issues: validationMessages(input.error) }), true)
        if (entry.changes === 'shared') {
          changed(await changes.proposed(run, entry.name, input.data))
          return answer(JSON.stringify({ waits: 'It is not done. The person sees it under your answer, and carries it out or turns it down there.' }))
        }
        const call = () => entry.run(input.data, context)
        const { answer: { status, body, image }, changes: made } = entry.changes ? await changes.drafted(run, entry.name, input.data, context.calls, call) : { answer: await call(), changes: [] }
        made.forEach(changed)
        const text = (typeof body === 'string' ? body : JSON.stringify(body)).slice(0, assistantLimits.toolChars)
        if (status < 400) {
          read(text)
          if (!entry.changes) for (const [key, value] of Object.entries(input.data)) if (['materialId', 'learningId', 'lectureId'].includes(key)) opened(value as string)
          if (entry.name === 'open' && !['group', 'person', 'access'].includes(input.data.kind as string)) opened(input.data.id as string)
          if (entry.name === 'search_materials') for (const { material } of (body as { passages: { material: { id: string } }[] }).passages) opened(material.id)
        }
        const said = answer(text, status >= 400)
        return image ? { ...said, content: [...said.content, { type: 'image' as const, data: toBase64(image.bytes), mimeType: image.type }] } : said
      },
    })),
    calculateTool,
  ]
}
