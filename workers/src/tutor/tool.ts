import type { AgentTool } from '@earendil-works/pi-agent-core'
import { z } from 'zod'

/** Publish the Zod contract as JSON Schema. The Agent parses calls against that schema before execute. */
export function tutorTool<T>(name: string, description: string, schema: z.ZodType<T>,
  run: (args: T, signal: AbortSignal) => object | Promise<object>): AgentTool {
  return {
    name, label: name, description, parameters: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }),
    async execute(_id, args, signal) {
      const result = await run(args as T, signal!)
      return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result, isError: 'error' in result }
    },
  }
}
