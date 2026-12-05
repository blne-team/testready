import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { newId, requestBodyLimits } from '@testready/shared'
import staticHeaders from '../../frontend/public/_headers?raw'
import site from '../src/site'
import { uuid } from '../src/platform/http'
import { api, call, expectStatus, json, session } from './helpers/api'
import { generation, signedIn } from './helpers/fixtures'
import { askSearchTutor } from './helpers/tutor'

beforeEach(() => seedModelProfile())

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

describe('ids', () => {
  const v7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  it('validate RFC 9562 UUIDs of any version and nothing else', () => {
    for (const id of [newId(), '6ba7b810-9dad-11d1-80b4-00c04fd430c8', '0b5ab5b0-6a5c-4b7a-9a0e-2ef5d0e9b0c1']) expect(uuid.test(id)).toBe(true)
    for (const id of [newId().toUpperCase(), newId().slice(1), '01a23f7f-1d4d-760e-cd11-61c86396eec4', `${newId()}0`]) expect(uuid.test(id)).toBe(false)
  })

  it('are time-ordered UUIDv7s when the Worker creates them', async () => {
    const learner = await signedIn('alice', { permissions: ['generate.run', 'search.view', 'search.explain'] })
    const { questions } = await json(await call(`${api}/tools/generate`, { cookie: learner.cookie, method: 'POST', body: generation }))
    const { turnId } = await askSearchTutor(learner.cookie)
    const runs = await env.DB.prepare('SELECT id FROM tutor_runs').all<{ id: string }>()
    const ids = [...questions.map((item: { id: string }) => item.id), turnId, ...runs.results.map(run => run.id)]
    expect(ids.length).toBeGreaterThan(2)
    for (const id of ids) expect(id).toMatch(v7)
    expect(await json(await call(`${api}/tools/generate`, { cookie: learner.cookie, method: 'POST', body: generation })))
      .toSatisfy(({ questions: later }: { questions: { id: string }[] }) => later.every(item => item.id > questions[0].id))
  })
})

describe('sign-in rate limits', () => {
  it('limit starting a sign-in, agent registration and agent token requests per address, each under its own key', async () => {
    const keys: string[] = []
    const limited = { ...env, LOGIN_LIMIT: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: false } } } }
    for (const path of ['/auth/start', '/oauth/register', '/oauth/token']) {
      const response = await site.fetch(new Request(`${env.APP_ORIGIN}${api}${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9' } }), limited)
      expect(await json(response, 429)).toEqual({ error: 'rate_limited' })
    }
    expect(keys).toEqual(['sign-in:203.0.113.9', 'agent-registration:203.0.113.9', 'agent-token:203.0.113.9'])
  })
})
