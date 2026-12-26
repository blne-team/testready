import type { z } from 'zod'
import { newId, type HostedErrorCode, type Permission } from '@testready/shared'
import type { Bindings } from '../../platform/web/http'
import type { AgentCalls, AgentPlace, ApiCall, Refusal } from '../app-call'

/** What a tool acts with: the deployment, the agent's place in it and the API there, and the address of the organization's pages. */
export interface ToolContext { env: Bindings; calls: AgentCalls; place: AgentPlace; pages: string }
/** What a tool answers: a body, sent as JSON unless it is text already, and a picture it may come with. */
export interface ToolAnswer { status: number; body: unknown; image?: { bytes: Uint8Array<ArrayBuffer>; type: string } }
/** A tool's API request; `answer` shapes what one that succeeded answers, such as naming the id the tool chose for what it made. */
export type ToolRequest = ApiCall & { answer?: (body: unknown) => unknown }
/** A request a tool refuses to make, answered as the API answers an error. */
export type ToolRefusal = { refused: Refusal }

/**
 * What a tool may change. `drafts` are seen only by those who prepare them, or are the person's own; `shared` is what
 * others see or can reach. A tool without either only reads.
 */
type Changes = 'drafts' | 'shared'

export interface AgentTool {
  name: string
  /** Offered to someone who holds any of these somewhere; left out for a tool anyone may use. The API decides each use. */
  needs?: readonly Permission[]
  description: string
  input: z.ZodObject
  changes?: Changes
  /** For an agent someone connects alone: it takes files or whole texts, which such an agent has at hand. */
  outside?: true
  /** Answers a picture: the assistant is offered it where its model reads pictures. */
  picture?: true
  run: (args: Record<string, unknown>, context: ToolContext) => Promise<ToolAnswer>
}

/** What to do about a refusal, for an agent that would else only know its code. */
const next: Partial<Record<HostedErrorCode, string>> = {
  not_allowed: 'The person, or the roles they gave you, may not do this here. Tell them. They can change your roles in Settings.',
  not_found: 'It is not there, or not in reach. Check the id with list or open.',
  invalid_request: 'Correct what `issues` names. The form is in this tool\'s description, or in guide.',
  management_conflict: 'It changed since you read it. `current` is how it is now: put your change into that, and save again at its revision.',
  source_unavailable: 'It names something that is not in this course or not published. Look the ids up again with list or open.',
  not_ready: '`problems` says what is missing. Put it right, then publish again.',
  agents_paused: 'The person has a timed exam running. Tell them, and wait until it is over.',
  lesson_id_taken: 'Each id is used once in a whole lesson. Give those in `ids` another.',
  lesson_media_unknown: 'The lecture has no such file for this kind of object. Add it with add_lesson_media, then use the id it answers.',
  lesson_page_unknown: '`order` names a page that is not written yet. Send it in `pages`, or leave it out.',
  lesson_too_large: 'Send fewer pages in one call, and the rest in the next.',
  practice_set_batch_too_large: 'Send fewer questions in one call, and the rest in the next.',
  material_batch_too_large: 'Send fewer sections in one call, and the rest in the next.',
  material_section_too_long: 'Split the section at a paragraph end, and keep its locator.',
  material_save_changed: 'That save is over or was begun again. Begin it anew with save_material.',
  text_storage_limit: 'The person\'s storage is full: `used` of `limit` bytes. Tell them.',
  file_storage_limit: 'The person\'s storage is full: `used` of `limit` bytes. Tell them.',
  agent_file_too_large: 'Make the file smaller than `maxBytes`, or ask the person to add it in the editor.',
  lesson_view_unavailable: 'This site cannot take pictures. Rely on check_lesson, and ask the person to look at the storyboard.',
  rate_limited: 'Wait ten seconds, or do something else first, then try once more.',
  image_provider_unavailable: 'No service makes images here. Draw an illustration instead, or ask the person for a picture.',
  ai_unavailable: 'The organization has not set this service up. Tell the person: it is under Manage, AI.',
  last_owner: 'An organization keeps at least one owner. Make someone else an owner first.',
  role_does_not_fit: 'That role does nothing at this kind of place. Choose another role or another place.',
  name_taken: 'Another one has this name. Use that one, or choose another name.',
}
const advised = (body: unknown) => {
  const advice = next[(body as Refusal).error]
  return advice ? { ...body as Refusal, next: advice } : body
}

/** A tool whose `run` is typed by its input, which has been checked before it runs. */
export function acting<Input extends z.ZodObject>({ run, ...definition }: Omit<AgentTool, 'input' | 'run'> & {
  input: Input; run: (args: z.output<Input>, context: ToolContext) => Promise<ToolAnswer>
}): AgentTool {
  return {
    ...definition,
    async run(args, context) {
      const answer = await run(args as z.output<Input>, context)
      return answer.status < 400 ? answer : { ...answer, body: advised(answer.body) }
    },
  }
}

/** A tool that makes one API request; `created` is a new id the request may use for what it creates, and `pages` where the organization's pages are. */
export const tool = <Input extends z.ZodObject>({ request, ...definition }: Omit<AgentTool, 'input' | 'run'> & {
  input: Input; request: (args: z.output<Input>, created: string, pages: string) => ToolRequest | ToolRefusal
}) => acting<Input>({
  ...definition,
  async run(args, { calls, pages }) {
    const made = request(args, newId(), pages)
    if ('refused' in made) return { status: 400, body: made.refused }
    const { answer = body => body, ...call } = made
    const { status, body } = await calls.json(call)
    return { status, body: status < 400 ? answer(body) : body }
  },
} as Parameters<typeof acting<Input>>[0])

/** `path` with the values of `query` that are given. */
export function withQuery(path: string, query: Record<string, string | undefined>) {
  const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)
  return given.length ? `${path}?${new URLSearchParams(given)}` : path
}
/** A refusal of a form that no field of its own can say. */
export const wrong = (issue: string): ToolRefusal => ({ refused: { error: 'invalid_request', issues: [issue] } })
