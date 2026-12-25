import { Hono } from 'hono'
import { z } from 'zod'
import { AuthorizationError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider'
import { accountPages, agentAccessLevels, type AgentAccess, type AgentConsentDecision, type AgentConsentOutcome, type AgentConsentRequest } from '@testready/shared'
import { AgentConnections } from '../access/agents'
import { platformRoute } from '../access/routes'
import { signedInAccount } from '../access/sessions'
import { agentEndpoints } from '../platform/agent-endpoints'
import { fail, type App, type RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { idField, notFound, parsed } from '../platform/request'

/** The most access a request asks for: `learning:author` includes reading. */
function requestedAccess(scopes: string[]): AgentAccess {
  return [...agentAccessLevels].reverse().find(level => scopes.includes(level)) ?? agentAccessLevels[0]
}

/** The OAuth scopes a token granted at `access` carries: that level and every level it includes. */
const grantedScopes = (access: AgentAccess) => agentAccessLevels.slice(0, agentAccessLevels.indexOf(access) + 1)

/** Sends the cookies the OAuth library binds the consent to this browser with. */
function sendCookies(c: RequestContext, headers: Headers) {
  for (const cookie of headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true })
}

/** Answers a consent request or decision the library refuses: malformed, expired, already used or from another browser. */
async function validRequest<T>(c: RequestContext, run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof AuthorizationError) return fail(c, 'agent_request_invalid', 400)
    throw error
  }
}

/**
 * OAuth consent for agents connecting through the MCP server, asked in the app. The authorization endpoint sends the
 * person to the app's connect page with the agent's request; the page signs them in if needed, reads what the agent asks
 * for here, and posts the person's answer back, with the one organization the agent is to work in. Allowing creates the
 * agent's session, which the agent then acts in.
 */
export const consentRoutes = new Hono<App>()
const route = platformRoute(consentRoutes)

route('GET', '/oauth/authorize', 'public', c => {
  const query = new URL(c.req.url).search.slice(1)
  return c.redirect(`/#${accountPages.connect}?request=${encodeURIComponent(query)}`, 302)
})

/** `?<the agent's authorization request>`: who is asking, where access goes, and the one-use handle to answer with. */
route('GET', '/oauth/consent', 'account', c => validRequest(c, async () => {
  const oauth = c.env.OAUTH_PROVIDER
  const authorization = new Request(`${c.env.APP_ORIGIN}${agentEndpoints.authorize}${new URL(c.req.url).search}`, { headers: c.req.raw.headers })
  const request = await oauth.parseAuthRequest(authorization)
  const [details, consent, organizations] = await Promise.all([oauth.describeConsent(request), oauth.beginConsent(request), new AgentConnections(c.env.DB).places(await sessionDigest(c))])
  sendCookies(c, consent.headers)
  return c.json({
    handle: consent.handle,
    client: { name: details.clientName, redirectHost: details.redirectHost, loopback: details.redirectIsLoopback },
    requested: requestedAccess(details.scope), organizations,
  } satisfies AgentConsentRequest)
}))

/** The person's answer to a consent request: its one-use `handle`, and whether they allow the agent, where and at what access. */
const consentBody = z.discriminatedUnion('decision', [
  z.strictObject({ handle: z.string(), decision: z.literal('deny') }),
  z.strictObject({ handle: z.string(), decision: z.literal('allow'), organization: idField, access: z.enum(agentAccessLevels) }),
]) satisfies z.ZodType<AgentConsentDecision>

route('POST', '/oauth/consent', 'account', async c => {
  const answer = await parsed(c, consentBody)
  const { handle } = answer
  const oauth = c.env.OAUTH_PROVIDER
  return validRequest(c, async () => {
    if (answer.decision === 'deny') {
      const denied = await oauth.denyConsent(c.req.raw, handle)
      sendCookies(c, denied.headers)
      return c.json({ redirectTo: denied.redirectTo } satisfies AgentConsentOutcome)
    }
    // Checked before the one-use handle is spent, so the person can still allow the agent after disconnecting another,
    // or deny it, which tells the agent.
    const { organization, access: level } = answer
    const [connections, session] = [new AgentConnections(c.env.DB), await sessionDigest(c)]
    const refusal = await connections.refusal(organization, session)
    if (refusal === 'not_found') return await signedInAccount(c.env.DB, session) ? notFound(c) : fail(c, 'sign_in_required', 401)
    if (refusal === 'limit') return fail(c, 'agent_limit', 409)
    const approved = await oauth.approveConsent(c.req.raw, handle, { scope: grantedScopes(level) })
    sendCookies(c, approved.headers)
    const details = await oauth.describeConsent(approved.request)
    const connection = await connections.connect(organization, session, { name: details.clientName, redirectHost: details.redirectHost }, level)
    if (!connection) {
      // The session ended or another agent took the last place since the check: the agent is told it was not allowed.
      const redirectTo = authorizationErrorRedirect(approved.request, 'access_denied', 'The agent could not be connected.')
      return c.json({ redirectTo } satisfies AgentConsentOutcome)
    }
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request, userId: c.get('account').id, scope: approved.request.scope,
      metadata: { agentId: connection.agentId },
      props: { agentId: connection.agentId, sessionToken: connection.token } satisfies AgentProps,
    })
    return c.json({ redirectTo } satisfies AgentConsentOutcome)
  })
})

/** What the MCP server receives with each verified token: the agent's connection and the session it acts in. */
export interface AgentProps {
  agentId: string
  sessionToken: string
}
