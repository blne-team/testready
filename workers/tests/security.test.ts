import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { api, call, json, session } from './helpers/api'

describe('site and app request boundary', () => {
  it('secures API responses with HSTS, CSP and no caching', async () => {
    const response = await call(`${api}/auth/session`, { cookie: await session('alice') })
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
    expect(response.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  })

  it('serves the application shell with HSTS', async () => {
    const response = await call('/')
    expect(response.status).toBe(200)
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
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
    expect(await json(await call(`${api}/auth/session`))).toEqual({ account: null })
  })
})
