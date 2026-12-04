import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { requestBodyLimits } from '@testready/shared'
import staticHeaders from '../../frontend/public/_headers?raw'
import { api, call, expectStatus, json, session } from './helpers/api'
import { signedIn } from './helpers/fixtures'

describe('site and app request boundary', () => {
  it('secures API responses with HSTS, CSP and no caching', async () => {
    const response = await call(`${api}/auth/session`, { cookie: await session('alice') })
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
    expect(response.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  })

  // In production static assets are served without the site Worker, which runs first only for /api, so their headers
  // come from the _headers file the build copies into the assets.
  it('declares HSTS and the content security policy for every static asset', () => {
    const rules = staticHeaders.split(/\n(?=\S)/).map(rule => rule.split('\n').map(line => line.trim()).filter(Boolean))
    const everyPath = rules.find(([path]) => path === '/*')!
    expect(everyPath).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains')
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
    expect(await json(await call(`${api}/auth/start`, { method: 'POST', from: 'https://wrong.test' }), 403)).toEqual({ error: 'invalid_origin' })
    const cookie = await session('alice')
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
