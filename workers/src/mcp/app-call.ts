import type { ExecutionContext } from 'hono'
import type { HostedErrorCode } from '@testready/shared'
import { AGENT_SESSION_HEADER } from '../platform/web/agent-endpoints'
import { apiBase } from '../platform/web/auth-endpoints'
import { digest } from '../platform/crypto/digest'
import type { Bindings } from '../platform/web/http'
import { SESSION_COOKIE } from '../platform/web/identity'

/** The application Worker's own API, called in-process. */
export type AppFetch = (request: Request, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response>

/** A request to an organization's API (`path` follows its address) made for an agent or the assistant: with a JSON `body`, or with a `file`'s bytes and media type as the browser uploads them. */
export interface ApiCall {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  file?: { bytes: Uint8Array<ArrayBuffer>; type: string }
}

/** What is answered as the API answers an error, though no request was made. */
export type Refusal = { error: HostedErrorCode } & Record<string, unknown>

/** Whose requests are made: the organization they are made in, and the token of the session, an agent's unless it is a person's own. */
export interface AgentPlace { organization: string; session: string; person?: true }

/** Makes requests to an organization's API in a session, so each meets exactly the authorization, validation and audit of the web app. */
export function agentCalls(app: AppFetch, env: Bindings, ctx: ExecutionContext, { organization, session, person }: AgentPlace) {
  const identity: Record<string, string> = person ? { Cookie: `${SESSION_COOKIE}=${session}` } : { [AGENT_SESSION_HEADER]: session }
  async function call({ method, path, body, file }: ApiCall) {
    // A file goes as the browser uploads one: its bytes with their type, length and SHA-256.
    const content: Record<string, string> = file
      ? { 'Content-Type': file.type, 'Content-Length': String(file.bytes.byteLength), 'X-Content-SHA256': await digest(file.bytes) }
      : { 'Content-Type': 'application/json' }
    return app(new Request(`${env.APP_ORIGIN}${apiBase}/orgs/${organization}${path}`, {
      method, headers: { Origin: env.APP_ORIGIN, ...content, ...identity },
      body: file?.bytes ?? (body === undefined ? undefined : JSON.stringify(body)),
    }), env, ctx)
  }
  return {
    call,
    /** `call`, its answer read as JSON (null for none). */
    async json(request: ApiCall) {
      const response = await call(request)
      return { status: response.status, body: response.status === 204 ? null : await response.json() }
    },
  }
}
export type AgentCalls = ReturnType<typeof agentCalls>
