import type { HostedErrorCode } from '@testready/shared'
import { AGENT_SESSION_HEADER } from '../platform/agent-endpoints'
import { apiBase } from '../platform/auth-endpoints'
import { digest } from '../platform/digest'
import type { Bindings } from '../platform/http'

/** The application Worker's own API, called in-process. */
export type AppFetch = (request: Request, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response>

/** An API request made for an agent: with a JSON `body`, or with a `file`'s bytes and media type as the browser uploads them. */
export interface ApiCall {
  method: 'GET' | 'POST' | 'PUT'
  path: string
  body?: unknown
  file?: { bytes: Uint8Array<ArrayBuffer>; type: string }
}

/** What is answered as the API answers an error, though no request was made. */
export type Refusal = { error: HostedErrorCode } & Record<string, unknown>

/** Makes API requests in the agent session `session`, so each meets exactly the authorization, validation and audit of the web app. */
export function agentCalls(app: AppFetch, env: Bindings, ctx: ExecutionContext, session: string) {
  async function call({ method, path, body, file }: ApiCall) {
    // A file goes as the browser uploads one: its bytes with their type, length and SHA-256.
    const content: Record<string, string> = file
      ? { 'Content-Type': file.type, 'Content-Length': String(file.bytes.byteLength), 'X-Content-SHA256': await digest(file.bytes) }
      : { 'Content-Type': 'application/json' }
    return app(new Request(`${env.APP_ORIGIN}${apiBase}${path}`, {
      method, headers: { Origin: env.APP_ORIGIN, ...content, [AGENT_SESSION_HEADER]: session },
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
