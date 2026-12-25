import type { AgentTool as PiTool } from '@earendil-works/pi-agent-core'
import { assistantLimits, type Permission } from '@testready/shared'
import { z } from 'zod'
import { tools as agentTools, tool, withQuery, type AgentTool, type ToolContext } from '../mcp/tools'
import { idField } from '../platform/request'

/**
 * What the assistant can do: the tools connected agents have (`mcp/tools.ts`), called in the person's own session, and
 * those below, which are about the person's own learning. Step 1 only reads (design/platform/assistant.md#order-of-work).
 */

const schemaOf = (input: z.ZodType) => z.toJSONSchema(input, { target: 'draft-7', io: 'input' })
const course = idField.optional().describe('Only this course')
const words = z.string().trim().min(1).max(100).optional().describe('Words in the title')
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

/** Pictures and the lesson format are for writing lessons. */
const forAuthors = new Set(['view_page', 'lesson_guide'])

const own: AgentTool[] = [
  tool({
    name: 'my_learning', readOnly: true,
    description: 'How the person stands: the lectures they have under way and can go on with, their exams, and the learnings where they have mistakes to retry.',
    input: z.object({}),
    // The week it also counts begins when the person's day did, which nothing here needs to know exactly.
    request: () => ({ method: 'GET', path: `/home?today=${Date.now()}` }),
  }),
  tool({
    name: 'my_mistakes', readOnly: true,
    description: 'The questions of a learning the person last answered wrongly, latest first, with their answer and, where they may see it, the solution.',
    input: z.object({ learningId: idField }), request: ({ learningId }) => ({ method: 'GET', path: `/learnings/${learningId}/mistakes` }),
  }),
  tool({
    name: 'find_lectures', readOnly: true, description: 'Lectures the person can open, by title.',
    input: z.object({ courseId: course, title: words }), request: ({ courseId, title }) => ({ method: 'GET', path: withQuery('/lectures', { course: courseId, q: title }) }),
  }),
  tool({
    name: 'find_practice', readOnly: true, description: 'Practice sets the person can practise, by title.',
    input: z.object({ courseId: course, title: words }), request: ({ courseId, title }) => ({ method: 'GET', path: withQuery('/practice/sets', { course: courseId, q: title }) }),
  }),
  tool({
    name: 'find_courses', readOnly: true, description: 'Courses the person can reach, by title.',
    input: z.object({ title: words }), request: ({ title }) => ({ method: 'GET', path: withQuery('/courses', { q: title }) }),
  }),
]

/**
 * The tools of one run, for someone who holds `held` somewhere. `read` hears each answer as the model gets it, and
 * `opened` what it opened, which the reply then rests on.
 */
export function assistantTools(context: ToolContext, held: readonly Permission[], { read, opened }: { read: (text: string) => void; opened: (id: string) => void }): PiTool[] {
  const offered = [...own, ...agentTools.filter(entry => entry.readOnly && !forAuthors.has(entry.name) && (!entry.needs || entry.needs.some(permission => held.includes(permission))))]
  return [
    ...offered.map((entry): PiTool => ({
      name: entry.name, label: entry.name, description: entry.description, parameters: schemaOf(entry.input),
      async execute(_id, args) {
        // pi has checked the call against the tool's form; its own rules, such as those of an id, are checked here.
        const input = entry.input.safeParse(args)
        if (!input.success) return answer(JSON.stringify({ error: 'invalid_request' }), true)
        const { status, body } = await entry.run(input.data, context)
        const text = (typeof body === 'string' ? body : JSON.stringify(body)).slice(0, assistantLimits.toolChars)
        if (status < 400) {
          read(text)
          for (const [key, value] of Object.entries(input.data)) if (['materialId', 'learningId', 'lectureId'].includes(key)) opened(value as string)
          if (entry.name === 'search_materials') for (const { material } of (body as { passages: { material: { id: string } }[] }).passages) opened(material.id)
        }
        return answer(text, status >= 400)
      },
    })),
    calculateTool,
  ]
}
