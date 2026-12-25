import { env } from 'cloudflare:workers'
import { expect } from 'vitest'
import { accountPages, agentScope, type AgentConsentDecision, type AgentConsentOutcome, type AgentConsentRequest, type AgentRolesInput } from '@testready/shared'
import { AgentConnections } from '../../src/access/agents'
import { AGENT_SESSION_HEADER } from '../../src/platform/agent-endpoints'
import { api, cookieOf, cookies, origin, rawCall } from './api'
import { sessionDigestOf, type TestMember } from './organizations'

export const redirectUri = 'https://agent.example/callback'

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

/** A PKCE verifier and its S256 challenge. */
export async function pkce() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  return { verifier, challenge }
}

/** Registers an MCP client the way agents do, by dynamic client registration. */
export async function registerClient(name = 'Study Agent') {
  const response = await rawCall(`${api}/oauth/register`, {
    method: 'POST', body: { client_name: name, redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { client_id: string }).client_id
}

/** The authorize URL path a client sends the person to. */
export function authorizePath(clientId: string, challenge: string, scope: string = agentScope, state = 'agent-state') {
  return `${api}/oauth/authorize?${new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope, state, code_challenge: challenge, code_challenge_method: 'S256',
    resource: `${origin}${api}/mcp`,
  })}`
}

/** The agent's authorization request the app's connect page receives, from where the authorization endpoint sends the person. */
export async function connectRequest(path: string) {
  const response = await rawCall(path)
  expect(response.status).toBe(302)
  const location = new URL(response.headers.get('Location')!, origin)
  expect(location.pathname + location.hash.split('?')[0]).toBe(`/#${accountPages.connect}`)
  return new URLSearchParams(location.hash.split('?')[1]).get('request')!
}

/**
 * Opens consent for the authorization request at `path` signed in with `cookie`, as the connect page does: returns what
 * the person is asked, the response, and the cookies with the one that binds the handle to this browser.
 */
export async function openConsent(cookie: string, path: string) {
  const response = await rawCall(`${api}/oauth/consent?${await connectRequest(path)}`, { cookie })
  const text = await response.clone().text()
  expect(response.status, text).toBe(200)
  const consent = JSON.parse(text) as AgentConsentRequest
  return { response, consent, handle: consent.handle, cookie: cookies(cookie, cookieOf(response, '__Host-oauth-'))! }
}

/** Answers consent as the connect page posts it: denied, or allowed in the organization at the access the person chose. */
export function answerConsent(cookie: string, handle: string, allowed: { organization: string; roles: AgentRolesInput } | null) {
  return rawCall(`${api}/oauth/consent`, { cookie, method: 'POST', body: (allowed ? { handle, decision: 'allow', ...allowed } : { handle, decision: 'deny' }) satisfies AgentConsentDecision })
}

/** Exchanges an authorization code for tokens, as the client does. */
export async function exchangeCode(clientId: string, code: string, verifier: string) {
  const response = await env.SITE.fetch(new Request(`${origin}${api}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier,
      resource: `${origin}${api}/mcp` }),
  }))
  const text = await response.text()
  expect(response.status, text).toBe(200)
  return JSON.parse(text) as { access_token: string; refresh_token?: string; scope: string }
}

/** Exchanges a refresh token for new tokens, as the client does when its access token expires; the token endpoint's response. */
export function refreshTokens(clientId: string, refreshToken: string) {
  return env.SITE.fetch(new Request(`${origin}${api}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }),
  }))
}

/** Connects an agent of `who` to `organization` with `roles` (null: all its person may do), end to end, and returns its access token. */
export async function connectAgent(organization: { id: string }, { cookie }: { cookie: string }, roles: AgentRolesInput = null, name = 'Study Agent') {
  const clientId = await registerClient(name)
  const { verifier, challenge } = await pkce()
  const consent = await openConsent(cookie, authorizePath(clientId, challenge))
  const approved = await answerConsent(consent.cookie, consent.handle, { organization: organization.id, roles })
  const text = await approved.text()
  expect(approved.status, text).toBe(200)
  const location = new URL((JSON.parse(text) as AgentConsentOutcome).redirectTo)
  const code = location.searchParams.get('code')!
  const tokens = await exchangeCode(clientId, code, verifier)
  return { clientId, token: tokens.access_token, tokens, location }
}

let rpcId = 0
/** Sends one MCP JSON-RPC request over Streamable HTTP with the access token and returns its result or error. */
export async function mcp(token: string | undefined, method: string, params: object = {}) {
  const response = await env.SITE.fetch(new Request(`${origin}${api}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  }))
  const text = await response.text()
  if (!response.ok) return { status: response.status, headers: response.headers, text }
  const data = response.headers.get('Content-Type')?.startsWith('text/event-stream')
    ? JSON.parse(text.split('\n').find(line => line.startsWith('data: '))!.slice(6)) : JSON.parse(text)
  return { status: response.status, headers: response.headers, text, data }
}

/** Initializes an MCP session and calls `tool` with `args`, returning the parsed tool result. */
export async function callTool(token: string, tool: string, args: object) {
  const result = await mcp(token, 'tools/call', { name: tool, arguments: args })
  expect(result.status, result.text).toBe(200)
  const { content, isError } = result.data.result as { content: { text: string }[]; isError?: boolean }
  return { isError: !!isError, body: JSON.parse(content[0]!.text) }
}

export const initialize = (token: string) => mcp(token, 'initialize', {
  protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-agent', version: '1.0.0' },
})

/**
 * Connects an agent of `who` without the OAuth ceremony, and answers its id and the token of its session. Agents only ever
 * get this token inside the OAuth library's encrypted props, so a test uses it to call the API as the MCP server does.
 */
export async function agentSession(organization: { id: string }, who: TestMember, roles: AgentRolesInput = null) {
  return (await new AgentConnections(env.DB).connect(organization.id, await sessionDigestOf(who), { name: 'Direct agent', redirectHost: 'agent.example' }, roles))!
}

/** A request to the application Worker as the MCP server makes it, carrying `token` in the agent session header. */
export function asAgent(token: string, path: string, method = 'GET', body?: unknown) {
  return env.APP.fetch(new Request(`${origin}${api}${path}`, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', [AGENT_SESSION_HEADER]: token },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
}
