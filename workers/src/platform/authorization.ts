import type { Handler, Hono } from 'hono'
import { agentMay, type AgentAccess } from '@testready/shared'
import { agentSession, IdentityRepository, sessionToken } from './identity'
import { defaultBodyLimit, hasBodyLimit, type Actor, type App, type RequestContext } from './http'
import { allows, groupOperations, hasOperation, type Operation } from './policy'
import { idParam, notFound } from './request'

/** The account a request acts for, and for an agent's session the access the person granted it. */
export async function sessionAccount(c: RequestContext): Promise<Actor | null> {
  const token = sessionToken(c)
  const account = token ? await new IdentityRepository(c.env.DB).actor(token, agentSession(c)) : null
  return account && { ...account, aiCapabilities: c.get('aiCapabilities') }
}

/** Whether `actor` may use `operation` on this request with its grants. */
function permits(c: RequestContext, actor: Actor, operation: Operation) {
  return allows(actor, operation, groupScope(c, operation))
}

export function denied(c: RequestContext) {
  return c.json({ error: 'not_allowed' }, 403)
}

function groupScope(c: RequestContext, operation: Operation) {
  return hasOperation(groupOperations, operation) ? idParam(c, 'id') : undefined
}

export async function reauthorize(c: RequestContext, operation: Operation) {
  const account = await sessionAccount(c)
  if (!account || account.id !== c.get('actor').id) {
    return { account: null, response: c.json({ error: 'sign_in_required' }, 401) }
  }
  if (!permits(c, account, operation)) return { account: null, response: denied(c) }
  return { account, response: null }
}

/**
 * How a route admits agents: `agent` opens it to agent sessions granted at least that access. Routes open only exactly what
 * the MCP tools call, so every other route, including publishing and deleting, refuses agents whatever the account's grants.
 */
export interface RouteOptions {
  agent?: AgentAccess
}

type RouteArguments<Path extends string> = [RouteOptions, ...Handler<App, Path>[]] | Handler<App, Path>[]

export function hostedRoute(router: Hono<App>, { hideForbidden = false } = {}) {
  return <Path extends string>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | ('PUT' | 'PATCH' | 'DELETE')[],
    path: Path,
    operation: Operation,
    ...rest: RouteArguments<Path>
  ) => {
    const [options, handlers] = typeof rest[0] === 'function' ? [{}, rest as Handler<App, Path>[]] : [rest[0] as RouteOptions, rest.slice(1) as Handler<App, Path>[]]
    const authorize: Handler<App, Path> = async (c, next) => {
      if (operation !== 'public') {
        const actor = await sessionAccount(c)
        if (!actor) return c.json({ error: 'sign_in_required' }, 401)
        const agentAllowed = !actor.agentAccess || (!!options.agent && agentMay(actor.agentAccess, options.agent))
        if (!agentAllowed || !permits(c, actor, operation)) {
          return hideForbidden ? notFound(c) : denied(c)
        }
        c.set('actor', actor)
      }
      c.set('operation', operation)
      await next()
    }
    const methods = typeof method === 'string' ? [method] : method
    // Every request that can carry a body is size-limited; routes that accept more name their own limit.
    const limit = methods.some(name => name !== 'GET') && !handlers.some(hasBodyLimit) ? [defaultBodyLimit as Handler<App, Path>] : []
    router.on(methods, path, authorize, ...limit, ...handlers)
  }
}
