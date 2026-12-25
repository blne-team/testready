import type { Handler, Hono } from 'hono'
import { peoplesAlone, type Permission } from '@testready/shared'
import { defaultBodyLimit, fail, hasBodyLimit, type App, type RequestContext } from '../platform/web/http'
import { agentSession, sessionDigest } from '../platform/web/identity'
import { idParam } from '../platform/web/request'
import { admits, authorize, isAdmitted, takingExam, type Admitted, type Decision, type Scope } from './access'
import { signedInAccount, type SignedInAccount } from './accounts/sessions'

declare module 'hono' {
  interface ContextVariableMap {
    /** The person signed in, for a route of their own account or of operators. */
    account: SignedInAccount
    /** The organization and session a route acts in. */
    scope: Scope
    /** Asks again what admitted the route, for a guarded write that changed nothing. */
    decide: () => Promise<Decision>
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const refusals = { 401: 'sign_in_required', 403: 'not_allowed', 404: 'not_found' } as const
const refuse = (c: RequestContext, status: 401 | 403 | 404) => fail(c, refusals[status], status)

function register(router: Hono<App>, method: Method, path: string, admit: Handler<App>, handlers: Handler<App>[]) {
  // Every request that can carry a body is size-limited; a route that accepts more names its own limit.
  const limit = method !== 'GET' && !handlers.some(hasBodyLimit) ? [defaultBodyLimit as Handler] : []
  router.on(method, path, admit, ...limit, ...handlers)
}

/**
 * Routes of the platform: open to anyone (`public`), to the person signed in to this browser for their own account
 * (`account`), or to operators (`operator`). An agent's session is nobody here.
 */
export const platformRoute = (router: Hono<App>) => (method: Method, path: string, who: 'public' | 'account' | 'operator', ...handlers: Handler<App>[]) =>
  register(router, method, path, async (c, next) => {
    if (who !== 'public') {
      const account = await signedInAccount(c.env.DB, await sessionDigest(c))
      if (!account) return refuse(c, 401)
      if (who === 'operator' && !account.operator) return refuse(c, 403)
      c.set('account', account)
    }
    await next()
  }, handlers)

/**
 * What admits a session to a route: a permission; `member`, for what every active member may do for themself, which no
 * agent may; `records`, for their own records, which stay theirs to take away while they are suspended; or `guarded`, any live session of the organization, where the statement itself decides on a resource the
 * route learns from its body or its rows.
 */
export type Needs = Permission | Admitted

/** Where a route's permission is asked: at the organization, or at the resource its path parameter names. */
export type At = 'organization' | { param: string }

/**
 * Routes of an organization, at `/orgs/:organization`. Each names what it needs (`Needs`) and where a permission is asked.
 * The organization always comes from the address. What stays with people
 * (`peoplesAlone`) refuses their agents. An agent waits while its person has a timed exam running.
 */
export const organizationRoute = (router: Hono<App>) => {
  const at = (method: Method, path: string, needs: Needs, where: At, ...handlers: Handler<App>[]) =>
    register(router, method, `/orgs/:organization${path}`, async (c, next) => {
      const scope = { db: c.env.DB, organization: idParam(c, 'organization'), session: await sessionDigest(c) }
      const decide = () => isAdmitted(needs) ? admits(scope, needs) : authorize(scope, needs, where === 'organization' ? scope.organization : idParam(c, where.param))
      if ((needs === 'member' || needs === 'records' || peoplesAlone.includes(needs as Permission)) && agentSession(c)) return refuse(c, 403)
      const decision = await decide()
      if (!decision.allowed) return refuse(c, decision.status)
      if (agentSession(c) && await takingExam(scope)) return fail(c, 'agents_paused', 403)
      c.set('scope', scope)
      c.set('decide', decide)
      await next()
    }, handlers)
  return at
}

/** For a route that takes a secret or sets what agents may do, beside its permission: an agent is refused, whatever roles it holds. */
export const inPersonOnly: Handler<App> = async (c, next) => agentSession(c) ? refuse(c, 403) : next()

/** The refusal when what admitted the route has ended since, such as while a provider answered; null while it still holds. */
export async function lostAccess(c: RequestContext) {
  const decision = await c.get('decide')()
  return decision.allowed ? null : refuse(c, decision.status)
}

/**
 * The answer to a guarded write that changed nothing: the refusal when access ended since the route admitted it; else 404
 * when `there` says the record is not there or not the actor's to change, and 409 when it moved on, with the record as it is
 * now when the caller read it.
 */
export async function unchanged(c: RequestContext, there?: () => Promise<boolean>, current?: object | null) {
  const refused = await lostAccess(c)
  if (refused) return refused
  return !there || await there() ? fail(c, 'management_conflict', 409, current === undefined ? {} : { current }) : refuse(c, 404)
}

/** A record a page saves, as it is now (`current`, null when it is not there), and the revision the page read (null for a new one). */
export interface SavedOver { revision: number | null; current: () => Promise<{ revision: number } | null> }

/**
 * The answer to a guarded write that changed nothing, by what it needed: `permission` on `resource`. A refusal when the
 * session does not hold it there. Else the record moved on since the page read it, and is answered as it is now; or it is
 * as the page read it, and the save names something that is not there or not theirs to use.
 */
export async function unsaved(c: RequestContext, permission: Permission, resource: string, { revision, current }: SavedOver) {
  const decision = await authorize(c.get('scope'), permission, resource)
  if (!decision.allowed) return refuse(c, decision.status)
  const now = await current()
  return (now?.revision ?? null) === revision ? fail(c, 'source_unavailable', 409) : fail(c, 'management_conflict', 409, { current: now })
}
