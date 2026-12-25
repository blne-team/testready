import { Hono } from 'hono'
import { StreamableHTTPTransport } from '@hono/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider'
import { agentRequestLimits, type Permission } from '@testready/shared'
import { heldSomewhere } from '../access/access'
import { AgentConnections } from '../access/accounts/agents'
import { fail, requestBodyLimit, type Bindings } from '../platform/web/http'
import { digest, toBase64 } from '../platform/crypto/digest'
import { agentEndpoints } from '../platform/web/agent-endpoints'
import { agentCalls, type AppFetch } from './app-call'
import type { AgentProps } from './consent'
import type { ToolContext } from './tools/tool'
import { tools } from './tools/tools'

/** One MCP server per request: the tools an agent that holds the permissions `held` can use. */
function agentServer(context: ToolContext, held: readonly Permission[]) {
  const server = new McpServer({ name: 'TestReady', version: '1.0.0' }, {
    instructions: 'TestReady is a place to learn any subject. A course holds study materials, learnings (paths of modules and lectures, each taught by a lesson: a board its author builds up in steps with narration), practice sets and exams. You act for one person in one organization, in the roles they gave you there, and reach nothing they cannot. Find things with list, read one with open, and what the materials say with search_materials. Answer and write from the materials, and cite where it comes from. Before you prepare something, read the guide\'s topic for it. What you save is a draft; publish, and change what others can reach, only when the person asked for it. A refusal says what to do next.',
  })
  for (const tool of tools(false)) {
    if (tool.needs && !tool.needs.some(permission => held.includes(permission))) continue
    server.registerTool(tool.name, {
      description: tool.description, inputSchema: tool.input,
      annotations: { readOnlyHint: !tool.changes, destructiveHint: tool.changes === 'shared', openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      const { status, body, image } = await tool.run(args, context)
      return {
        isError: status >= 400,
        content: [
          { type: 'text' as const, text: typeof body === 'string' ? body : JSON.stringify(body) },
          ...image ? [{ type: 'image' as const, data: toBase64(image.bytes), mimeType: image.type }] : [],
        ],
      }
    })
  }
  return server
}

/**
 * The MCP endpoint, behind the OAuth library: each request carries a verified token whose props name the agent's session.
 * A token outlives a session that ended, so the session is checked first and an ended one is refused as an invalid token,
 * the OAuth answer that makes the client connect again. Tools reach the app in-process with that session, so they meet
 * exactly the authorization, validation and audit of the web app: the agent's roles limit what it may do there.
 */
export function mcpHandler(app: AppFetch) {
  const mcp = new Hono<{ Bindings: Bindings }>()
  mcp.all(agentEndpoints.mcp, requestBodyLimit(agentRequestLimits.requestBytes, 'agent_request_too_large'), async c => {
    const ctx = c.executionCtx as OAuthResourceContext<AgentProps>
    const session = ctx.props.sessionToken
    const acting = await digest(session)
    const agent = await new AgentConnections(c.env.DB).acting(acting)
    if (!agent) {
      const metadata = `${c.env.APP_ORIGIN}${agentEndpoints.discovery.protectedResource}${agentEndpoints.mcp}`
      // RFC 6750's error vocabulary, as the library answers other invalid tokens.
      c.header('WWW-Authenticate', `Bearer realm="OAuth", error="invalid_token", error_description="The agent's session ended", resource_metadata="${metadata}"`)
      return fail(c, 'invalid_token', 401, { error_description: 'The agent was disconnected or its session ended.' })
    }
    const place = { organization: agent.organization, session }
    const held = await heldSomewhere({ db: c.env.DB, organization: agent.organization, session: acting })
    const transport = new StreamableHTTPTransport()
    await agentServer({ env: c.env, calls: agentCalls(app, c.env, ctx, place), place, pages: `${c.env.APP_ORIGIN}/#/o/${agent.slug}` }, held).connect(transport)
    return transport.handleRequest(c)
  })
  return { fetch: mcp.fetch }
}
