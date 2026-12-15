import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { newId, requestBodyLimits } from '@testready/shared'
import staticHeaders from '../../frontend/public/_headers?raw'
import site from '../src/site'
import { signInLimits } from '../src/platform/auth-endpoints'
import { api, call, expectStatus, json, manage, upload } from './helpers/api'
import { signedIn } from './helpers/fixtures'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))

describe('site and app request boundary', () => {
  it('secures API responses with HSTS, CSP and no caching', async () => {
    const response = await call(`${api}/auth/session`, { cookie: (await signedIn('alice')).cookie })
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
    expect(response.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  })

  it('secures stored objects, whole, ranged and HEAD, like every API response', async () => {
    const staff = await signedIn('owner', { role: 'owner' })
    const collection = newId()
    const image = newId()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Images', audience: 'signed_in', groupIds: [], revision: null }), 200)
    await expectStatus(upload(`${api}/manager/collections/${collection}/question-images/${image}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    const served = (headers: Record<string, string> = {}, method = 'GET') =>
      call(`${api}/catalog/images/${image}`, { cookie: staff.cookie, headers, method })
    for (const [response, status] of [[await served(), 200], [await served({ Range: 'bytes=0-3' }), 206], [await served({}, 'HEAD'), 200]] as const) {
      await response.arrayBuffer()
      expect(response.status).toBe(status)
      expect(response.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
    }
  })

  // In production static assets are served without the site Worker, which runs first only for /api, so their headers
  // come from the _headers file the build copies into the assets.
  it('declares HSTS and the content security policy for every static asset', async () => {
    const rules = staticHeaders.split(/\n(?=\S)/).map(rule => rule.split('\n').map(line => line.trim()).filter(Boolean))
    const everyPath = rules.find(([path]) => path === '/*')!
    // The same HSTS as the site Worker sends with everything it serves.
    const sent = (await call(`${api}/health`)).headers.get('Strict-Transport-Security')
    expect(sent).toMatch(/^max-age=\d+; includeSubDomains$/)
    expect(everyPath).toContain(`Strict-Transport-Security: ${sent}`)
    expect(everyPath).toContainEqual(expect.stringMatching(/^Content-Security-Policy: default-src 'self';.*frame-ancestors 'none'/))
    expect(everyPath).toContain('X-Content-Type-Options: nosniff')
  })

  it('limits request bodies on routes without their own limit', async () => {
    const staff = await signedIn('owner', { role: 'owner' })
    const oversized = { padding: 'x'.repeat(requestBodyLimits.default) }
    for (const [path, method] of [[`${api}/account/preferences`, 'PUT'], [`${api}/manager/data/retention`, 'PUT'], [`${api}/manager/site/languages`, 'PUT']]) {
      expect(await json(await call(path, { cookie: staff.cookie, method, body: oversized }), 413), path).toEqual({ error: 'invalid_request' })
    }
    await expectStatus(call(`${api}/account/preferences`, { cookie: staff.cookie, method: 'PUT', body: { saveAiConversations: false } }), 204)
  })

  it('answers API paths outside the hosted interface with not found', async () => {
    expect(await json(await call('/api/generate', { method: 'POST' }), 404)).toEqual({ error: 'not_found' })
    expect(await json(await call(`${api}/unknown`), 404)).toEqual({ error: 'not_found' })
  })

  it('rejects state-changing requests from another origin', async () => {
    expect(await json(await call(`${api}/auth/passkey/options`, { method: 'POST', from: 'https://wrong.test' }), 403)).toEqual({ error: 'invalid_origin' })
    const { cookie } = await signedIn('alice')
    expect((await call(`${api}/auth/logout`, { method: 'POST', cookie, from: 'https://wrong.test' })).status).toBe(403)
    expect((await call(`${api}/practice/attempts`, { cookie })).status).toBe(200)
  })

  it('serves the app only on the configured origin', async () => {
    const response = await env.SITE.fetch(new Request('https://other.example/api/v1/health'))
    expect(await json(response, 404)).toEqual({ error: 'not_found' })
    expect(await json(await call(`${api}/health`))).toEqual({ ok: true })
  })

  it('requires a session for account routes', async () => {
    expect(await json(await call(`${api}/practice/attempts`), 401)).toEqual({ error: 'sign_in_required' })
    expect((await json(await call(`${api}/auth/session`))).account).toBeNull()
  })
})

describe('sign-in rate limits', () => {
  const limitedPaths = ['/auth/passkey/options', '/auth/passkey', '/auth/link', '/auth/link/claim', '/auth/provider/start', '/oauth/register', '/oauth/token']

  it('limit passkey sign-in, one-time links, provider sign-in, agent registration and agent token requests per address, each under its own key', async () => {
    const keys: string[] = []
    const limited = { ...env, LOGIN_LIMIT: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: false } } } }
    for (const path of limitedPaths) {
      const response = await site.fetch(new Request(`${env.APP_ORIGIN}${api}${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9' } }), limited)
      expect(await json(response, 429)).toEqual({ error: 'rate_limited' })
    }
    expect(keys).toEqual(['sign-in-challenge', 'sign-in', 'account-link', 'account-link-claim', 'provider-sign-in', 'agent-registration', 'agent-token']
      .map(key => `${key}:203.0.113.9`))
  })

  // A limit on a path no route answers protects nothing: each limited path is one the application Worker serves, so renaming
  // a route without its limit fails here.
  it('limit only paths the application Worker serves', async () => {
    expect(Object.keys(signInLimits).sort()).toEqual(limitedPaths.map(path => `${api}${path}`).sort())
    for (const path of Object.keys(signInLimits)) {
      const response = await site.fetch(new Request(`${env.APP_ORIGIN}${path}`, {
        method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9', Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' }, body: '{}',
      }), env)
      expect(response.status, path).not.toBe(404)
      await response.body?.cancel()
    }
    const unknown = await site.fetch(new Request(`${env.APP_ORIGIN}${api}/auth/unknown`, {
      method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9', Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' }, body: '{}',
    }), env)
    expect(await json(unknown, 404)).toEqual({ error: 'not_found' })
  })

  it('refuse a request that carries no client address to limit', async () => {
    const response = await site.fetch(new Request(`${env.APP_ORIGIN}${api}/auth/passkey/options`, { method: 'POST', headers: { Origin: env.APP_ORIGIN } }), env)
    expect(await json(response, 400)).toEqual({ error: 'invalid_request' })
  })
})
