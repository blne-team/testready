import type { Handler, Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import type { HostedAccount } from '@testready/shared'
import { IdentityRepository, SESSION_COOKIE } from './identity'
import { defaultBodyLimit, hasBodyLimit, textField, uuid, type App, type RequestContext } from './http'
import { allows, groupOperations, hasOperation, type Operation } from './policy'

export async function sessionAccount(c: RequestContext): Promise<HostedAccount | null> {
  const token = getCookie(c, SESSION_COOKIE)
  const account = token ? await new IdentityRepository(c.env.DB).actor(token) : null
  return account && { ...account, aiCapabilities: c.get('aiCapabilities') }
}

export function denied(c: RequestContext) {
  return c.json({ error: 'not_allowed' }, 403)
}

function groupScope(c: RequestContext, operation: Operation) {
  return hasOperation(groupOperations, operation) ? textField(c.req.param('id'), uuid) : undefined
}

export async function reauthorize(c: RequestContext, operation: Operation) {
  const account = await sessionAccount(c)
  if (!account || account.id !== c.get('actor').id) {
    return { account: null, response: c.json({ error: 'sign_in_required' }, 401) }
  }
  if (!allows(account, operation, groupScope(c, operation))) return { account: null, response: denied(c) }
  return { account, response: null }
}

export function hostedRoute(router: Hono<App>, { hideForbidden = false } = {}) {
  return <Path extends string>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | ('PUT' | 'PATCH' | 'DELETE')[],
    path: Path,
    operation: Operation,
    ...handlers: Handler<App, Path>[]
  ) => {
    const authorize: Handler<App, Path> = async (c, next) => {
      if (operation !== 'public') {
        const actor = await sessionAccount(c)
        if (!actor) return c.json({ error: 'sign_in_required' }, 401)
        if (!allows(actor, operation, groupScope(c, operation))) {
          return hideForbidden ? c.json({ error: 'not_found' }, 404) : denied(c)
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
