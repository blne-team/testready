import type { Handler, Hono } from 'hono'
import { agentSession, IdentityRepository, sessionToken } from './identity'
import { defaultBodyLimit, fail, hasBodyLimit, type Actor, type App, type RequestContext } from './http'
import { allows, groupScoped, type Operation } from './policy'
import { idParam, notFound } from './request'

/** The account a request acts for. An agent's session is nobody here: it reaches the routes of its organization alone. */
async function sessionAccount(c: RequestContext): Promise<Actor | null> {
  const token = agentSession(c) ? '' : sessionToken(c)
  return token ? new IdentityRepository(c.env.DB).actor(token) : null
}

/** Whether `actor` may use `operation` on this request with its grants. */
function permits(c: RequestContext, actor: Actor, operation: Operation) {
  return allows(actor, operation, groupScope(c, operation))
}

export function denied(c: RequestContext) {
  return fail(c, 'not_allowed', 403)
}

function groupScope(c: RequestContext, operation: Operation) {
  return groupScoped(operation) ? idParam(c, 'id') : undefined
}

export async function reauthorize(c: RequestContext, operation: Operation) {
  const account = await sessionAccount(c)
  if (!account || account.id !== c.get('actor').id) {
    return { account: null, response: fail(c, 'sign_in_required', 401) }
  }
  if (!permits(c, account, operation)) return { account: null, response: denied(c) }
  return { account, response: null }
}

/**
 * The answer to a guarded write that changed nothing: 401 or 403 when the account lost the route's required
 * access, else 404 when `inReach` says the record is gone or out of the account's reach, and 409
 * `management_conflict` when it is there and moved on since the editor read it.
 */
export async function unchanged(c: RequestContext, inReach?: (account: Actor) => Promise<boolean>) {
  const { account, response } = await reauthorize(c, c.get('operation'))
  if (response) return response
  return !inReach || await inReach(account) ? fail(c, 'management_conflict', 409) : notFound(c)
}

export function hostedRoute(router: Hono<App>) {
  return <Path extends string>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: Path,
    operation: Operation,
    ...handlers: Handler<App, Path>[]
  ) => {
    const authorize: Handler<App, Path> = async (c, next) => {
      if (operation !== 'public') {
        const actor = await sessionAccount(c)
        if (!actor) return fail(c, 'sign_in_required', 401)
        if (!permits(c, actor, operation)) return denied(c)
        c.set('actor', actor)
      }
      c.set('operation', operation)
      await next()
    }
    // Every request that can carry a body is size-limited; routes that accept more name their own limit.
    const limit = method !== 'GET' && !handlers.some(hasBodyLimit) ? [defaultBodyLimit as Handler<App, Path>] : []
    router.on(method, path, authorize, ...limit, ...handlers)
  }
}
