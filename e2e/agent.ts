import { createHash, randomBytes } from 'node:crypto'
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { agentScope } from '@testready/shared'
import { origin } from './site.ts'

const api = `${origin}/api/v1`
/** Where the agent's own site receives its answer, which no journey really visits. */
const callback = 'https://agent.example/callback'

/** Someone's agent, such as an assistant on their computer, which connects to the site as any MCP client does. */
export class Agent {
  private token = ''
  private constructor(private readonly request: APIRequestContext, private readonly client: string, private readonly verifier: string) {}

  static async named(request: APIRequestContext, name: string) {
    const registered = await request.post(`${api}/oauth/register`, {
      data: { client_name: name, redirect_uris: [callback], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] },
    })
    expect(registered.status()).toBe(201)
    return new Agent(request, (await registered.json() as { client_id: string }).client_id, randomBytes(32).toString('base64url'))
  }

  /** The address it sends its person to, to ask for access. */
  get link() {
    return `${api}/oauth/authorize?${new URLSearchParams({
      response_type: 'code', client_id: this.client, redirect_uri: callback, scope: agentScope, state: 'e2e', resource: `${api}/mcp`,
      code_challenge: createHash('sha256').update(this.verifier).digest('base64url'), code_challenge_method: 'S256',
    })}`
  }

  /** Takes up what its person answers while `answer` runs: whether they let it in. */
  async answered(page: Page, answer: () => Promise<unknown>) {
    await page.route(`${callback}**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><title>Agent</title><p>Back at the agent</p></html>' }))
    await answer()
    await page.waitForURL(url => url.href.startsWith(callback))
    const code = new URL(page.url()).searchParams.get('code')
    if (!code) return false
    const exchanged = await this.request.post(`${api}/oauth/token`, {
      form: { grant_type: 'authorization_code', code, redirect_uri: callback, client_id: this.client, code_verifier: this.verifier, resource: `${api}/mcp` },
    })
    expect(exchanged.ok(), `tokens: ${exchanged.status()}`).toBe(true)
    this.token = (await exchanged.json() as { access_token: string }).access_token
    return true
  }

  /** Uses one of the site's tools: its answer, or the status the site refuses the agent with. */
  async use<T>(name: string, args: object): Promise<T | number> {
    const response = await this.request.post(`${api}/mcp`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    })
    if (!response.ok()) return response.status()
    const text = await response.text()
    const { result } = JSON.parse(text.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? text) as { result: { content: { text: string }[] } }
    return JSON.parse(result.content[0]!.text) as T
  }
}
