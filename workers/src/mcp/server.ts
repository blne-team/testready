import { Hono } from 'hono'
import { StreamableHTTPTransport } from '@hono/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider'
import { z } from 'zod'
import { agentMay, learningLimits, newId, requestBodyLimits, type AgentAccess } from '@testready/shared'
import { requestBodyLimit, type Bindings } from '../platform/http'
import { idField } from '../platform/request'
import { AGENT_SESSION_HEADER, agentEndpoints } from '../platform/agent-endpoints'
import { IdentityRepository } from '../platform/identity'
import {
  draftBody, learningCreateBody, lectureCreateBody, lectureSaveBody, materialReferenceInput, moduleBody, planBody, stepsBody, syllabusBody,
} from '../learning/authoring-input'
import type { AgentProps } from './consent'

/** The application Worker's own API, which every tool calls in-process with the agent's session. */
type AppFetch = (request: Request, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response>
/** An API request a tool makes. */
type ApiCall = { method: 'GET' | 'POST' | 'PUT'; path: string; body?: unknown }

const id = idField
const learning = { learningId: id.describe('The learning') }

interface AgentTool {
  name: string
  access: AgentAccess
  description: string
  input: z.ZodObject
  readOnly?: boolean
  /** The tool replaces something the agent may not have read, such as a lecture's whole canvas. */
  destructive?: boolean
  /** `created` is a new id the request may use for what it creates. */
  request: (args: Record<string, unknown>, created: string) => ApiCall
}

/** A tool whose request is typed by its input, which the MCP server has validated before the request is made. */
function tool<Input extends z.ZodObject>(definition: Omit<AgentTool, 'input' | 'request'> & {
  input: Input; request: (args: z.output<Input>, created: string) => ApiCall
}): AgentTool {
  return { ...definition, request: (args, created) => definition.request(args as z.output<Input>, created) }
}

/**
 * Each tool, the access it needs and the API request it makes. Write tools send the authoring routes' own bodies, so their
 * schemas are the routes' contracts. Agents read what the account can read and write drafts; nothing here publishes,
 * deletes or removes a lecture's recording, because only people do.
 */
const tools: AgentTool[] = [
  tool({
    name: 'list_learnings', access: 'learning:read', readOnly: true,
    description: 'The learnings the account can study (its own and published ones), and the collections it may create a learning of its own from.',
    input: z.object({}), request: () => ({ method: 'GET', path: '/learning' }),
  }),
  tool({
    name: 'list_collection_learnings', access: 'learning:read', readOnly: true,
    description: 'For staff: the learnings of a collection whose content the account manages, published or not.',
    input: z.object({ collectionId: id }),
    request: ({ collectionId }) => ({ method: 'GET', path: `/learning/authoring/collections/${collectionId}/learnings` }),
  }),
  tool({
    name: 'get_learning', access: 'learning:read', readOnly: true,
    description: 'A learning the account can author: its details, syllabus of modules and lectures, the published study materials of its collection with their sections, its practice sets and its tutor guide.',
    input: z.object(learning), request: ({ learningId }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}` }),
  }),
  tool({
    name: 'read_sections', access: 'learning:read', readOnly: true,
    description: 'The text of study material sections, to ground lecture content in them. Name each by materialId, revision and sectionId from get_learning.',
    input: z.object({ ...learning, sections: z.array(materialReferenceInput).min(1).max(learningLimits.references) }),
    request: ({ learningId, sections }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}/sections?${new URLSearchParams(
      sections.map(section => ['section', `${section.materialId}:${section.revision}:${section.sectionId}`]))}` }),
  }),
  tool({
    name: 'list_questions', access: 'learning:read', readOnly: true,
    description: 'The questions of one of the learning\'s practice sets, for lecture quizzes and checkpoints.',
    input: z.object({ ...learning, slug: id, version: z.number().int().min(1) }),
    request: ({ learningId, slug, version }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}/questions?${new URLSearchParams({ slug, version: String(version) })}` }),
  }),
  tool({
    name: 'get_lecture', access: 'learning:read', readOnly: true,
    description: 'A lecture draft: its details, checkpoint, revision and canvas.',
    input: z.object({ lectureId: id }), request: ({ lectureId }) => ({ method: 'GET', path: `/learning/authoring/lectures/${lectureId}` }),
  }),
  tool({
    name: 'create_learning', access: 'learning:author',
    description: 'Proposes a new learning on a collection. `owned` true makes it the account\'s own private learning; false makes a draft for the collection\'s staff to review and publish, which needs content rights on the collection. Returns the learning.',
    input: learningCreateBody.omit({ revision: true }),
    request: (input, created) => ({ method: 'PUT', path: `/learning/authoring/learnings/${created}`, body: { ...input, revision: null } }),
  }),
  tool({
    name: 'save_module', access: 'learning:author',
    description: 'Creates a module, last in a learning\'s syllabus (revision null and no moduleId), or saves one\'s title and description at the revision get_learning gave. Returns the module.',
    input: moduleBody.extend({ moduleId: id.optional() }),
    request: ({ moduleId, ...module }, created) => ({ method: 'PUT', path: `/learning/authoring/modules/${moduleId ?? created}`, body: module }),
  }),
  tool({
    name: 'create_lecture', access: 'learning:author',
    description: 'Creates a lecture, last in a module of the learning: title, objectives as observable actions, cited sections, links and a checkpoint of questions from one practice set. Returns the lecture.',
    input: lectureCreateBody.omit({ revision: true }),
    request: (lecture, created) => ({ method: 'PUT', path: `/learning/authoring/lectures/${created}`, body: { ...lecture, revision: null } }),
  }),
  tool({
    name: 'save_lecture', access: 'learning:author',
    description: 'Saves a lecture\'s details at the revision get_lecture or get_learning gave: title, objectives as observable actions, cited sections, links and a checkpoint of questions from one practice set. It stays in its module and place (order_syllabus moves it), and its recording stays as it is. Returns the lecture with its new revision.',
    input: lectureSaveBody.omit({ media: true }).extend({ lectureId: id }),
    request: ({ lectureId, ...lecture }) => ({ method: 'PUT', path: `/learning/authoring/lectures/${lectureId}`, body: lecture }),
  }),
  tool({
    name: 'order_syllabus', access: 'learning:author',
    description: 'Orders a learning\'s syllabus: every module in order, each with every lecture that is to sit in it in order, at the revisions get_learning gave. Moves lectures between modules. Leaving out or adding an item, or a stale revision, changes nothing. Returns the modules and lectures with their new places and revisions.',
    input: z.strictObject({ ...learning, ...syllabusBody.shape }),
    request: ({ learningId, modules }) => ({ method: 'PUT', path: `/learning/authoring/learnings/${learningId}/syllabus`, body: { modules } }),
  }),
  tool({
    name: 'write_lecture_steps', access: 'learning:author', destructive: true,
    description: 'Writes a lecture as the steps it is presented in, replacing its whole canvas at the revision get_lecture gave. Each step has a spoken narration, an explanation, the sections it teaches from, an optional diagram of labelled boxes and arrows, key points, a worked example with every step and a check, an optional quiz question from the learning\'s practice sets, and an optional moment of the lecture recording. Every fact must come from the cited sections (read them with read_sections). Returns the lecture and anything it could not use.',
    input: stepsBody.extend({ lectureId: id }),
    request: ({ lectureId, revision, steps }) => ({ method: 'PUT', path: `/learning/authoring/lectures/${lectureId}/steps`, body: { revision, steps } }),
  }),
  tool({
    name: 'plan_syllabus', access: 'learning:author',
    description: 'Asks TestReady\'s planner to draft modules and lectures for a learning from its collection\'s materials and question bank. Adds drafts; returns the learning and any gaps the materials cannot teach.',
    input: planBody.omit({ requestId: true }).extend(learning),
    request: ({ learningId, instructions }, created) =>
      ({ method: 'POST', path: `/learning/authoring/learnings/${learningId}/plan`, body: { instructions, requestId: created } }),
  }),
  tool({
    name: 'draft_lecture', access: 'learning:author', destructive: true,
    description: 'Asks TestReady\'s drafter to write one lecture as presented steps from its cited sections and the question bank, replacing its whole canvas at the given revision. Returns the lecture and anything it could not use.',
    input: draftBody.extend({ lectureId: id }),
    request: ({ lectureId, revision, instructions }) => ({ method: 'POST', path: `/learning/authoring/lectures/${lectureId}/draft`, body: { revision, instructions } }),
  }),
]

/** One MCP server per request: the agent's tools within the access it was granted. */
function agentServer(call: (request: ApiCall) => Promise<{ status: number; body: unknown }>, access: AgentAccess) {
  const server = new McpServer({ name: 'TestReady', version: '1.0.0' }, {
    instructions: 'TestReady prepares learners for exams. Collections hold study materials and question banks; learnings turn them into a syllabus of modules and lectures, each a canvas of presented steps with quizzes. You act for one signed-in account with its own permissions. Read the materials before writing, cite them, and leave publishing to people.',
  })
  for (const tool of tools) {
    if (!agentMay(access, tool.access)) continue
    server.registerTool(tool.name, {
      description: tool.description, inputSchema: tool.input,
      annotations: { readOnlyHint: !!tool.readOnly, destructiveHint: !!tool.destructive, openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      const { status, body } = await call(tool.request(args, newId()))
      return { isError: status >= 400, content: [{ type: 'text' as const, text: JSON.stringify(body) }] }
    })
  }
  return server
}

/**
 * The MCP endpoint, behind the OAuth library: each request carries a verified token whose props name the agent's session.
 * A token outlives a session that ended, so the session is checked first and an ended one is refused as an invalid token,
 * the OAuth answer that makes the client connect again. Tools reach the app in-process with that session, so they meet
 * exactly the authorization, validation and audit of the web app, and each route admits agents only at its own level.
 */
export function mcpHandler(app: AppFetch) {
  const mcp = new Hono<{ Bindings: Bindings }>()
  mcp.all(agentEndpoints.mcp, requestBodyLimit(requestBodyLimits.mcp), async c => {
    const ctx = c.executionCtx as OAuthResourceContext<AgentProps>
    const agent = await new IdentityRepository(c.env.DB).actor(ctx.props.sessionToken, true)
    if (!agent?.agentAccess) {
      const metadata = `${c.env.APP_ORIGIN}/.well-known/oauth-protected-resource${agentEndpoints.mcp}`
      // RFC 6750's error vocabulary, as the library answers other invalid tokens.
      return c.json({ error: 'invalid_token', error_description: 'The agent was disconnected or its session ended.' }, 401, {
        'WWW-Authenticate': `Bearer realm="OAuth", error="invalid_token", error_description="The agent's session ended", resource_metadata="${metadata}"`,
      })
    }
    const call = async ({ method, path, body }: ApiCall) => {
      const response = await app(new Request(`${c.env.APP_ORIGIN}/api/v1${path}`, {
        method, headers: { Origin: c.env.APP_ORIGIN, 'Content-Type': 'application/json', [AGENT_SESSION_HEADER]: ctx.props.sessionToken },
        body: body === undefined ? undefined : JSON.stringify(body),
      }), c.env, ctx)
      return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) }
    }
    const transport = new StreamableHTTPTransport()
    await agentServer(call, agent.agentAccess).connect(transport)
    return transport.handleRequest(c)
  })
  return { fetch: mcp.fetch }
}
