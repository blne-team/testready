import { describe, expect, it } from 'vitest'
import { account, api, call, json, manage, session, signIn } from './helpers/api'
import { owner, sql } from './helpers/fixtures'
import { identityProvider } from './helpers/identity-provider'
import { seedModelProfile } from './helpers/ai'

describe('OIDC sign-in', () => {
  it.each([
    ['a nonce from another login', { nonce: 'wrong' }],
    ['another audience', { aud: 'wrong' }],
    ['an invalid signature', { tamper: true }],
  ])('rejects an ID token with %s', async (_case, claims) => {
    const { succeeded, cookie } = await signIn('alice', claims)
    expect(succeeded).toBe(false)
    expect(cookie).toBeUndefined()
  })

  it('accepts each callback once', async () => {
    const first = await signIn('alice')
    expect(first.succeeded).toBe(true)
    const replay = await call(first.callbackPath, { cookie: first.login })
    expect(replay.headers.get('Location')).toMatch(/\/#\/signed-in\?result=failed$/)
  })

  it('maps each subject to one account across sessions, starting without permissions', async () => {
    const [alice, aliceAgain, bob] = await Promise.all([session('alice'), session('alice'), session('bob')])
    const [first, second, other] = await Promise.all([alice, aliceAgain, bob].map(account))
    expect(second.id).toBe(first.id)
    expect(other.id).not.toBe(first.id)
    expect(first.permissions).toEqual([])
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice }))).attempts).toEqual([])
    expect((await call(`${api}/catalog/sets`, { cookie: alice })).status).toBe(403)
  })

  it('says whether the account has a model for AI help, as the tutor resolves it', async () => {
    const alice = await session('alice')
    expect((await account(alice)).tutorModel).toBeNull()
    await seedModelProfile('openai/gpt-4o', 'openrouter')
    expect((await account(alice)).tutorModel).toEqual({ acceptsImages: true })
  })

  it('records an email address only when the provider verified it', async () => {
    expect((await account(await session('bob', { email: 'bob@example.com', email_verified: false }))).email).toBeNull()
    expect((await account(await session('bob', { email: 'bob@example.com' }))).email).toBe('bob@example.com')
  })

  it('revokes the previous session when the browser signs in again', async () => {
    const previous = await session('alice')
    const start = await call(`${api}/auth/start`, { method: 'POST' })
    const login = start.headers.getSetCookie()[0]!.split(';')[0]!
    const callback = await identityProvider.authorize((await start.json<{ url: string }>()).url, 'alice')
    const response = await call(`${callback.pathname}${callback.search}`, { cookie: `${login}; ${previous}` })
    expect(response.headers.get('Location')).toMatch(/\/#\/signed-in\?result=success$/)
    expect((await call(`${api}/practice/attempts`, { cookie: previous })).status).toBe(401)
  })
})

describe('sessions', () => {
  it('signs out only the current session', async () => {
    const [current, other] = [await session('alice'), await session('alice')]
    expect((await call(`${api}/auth/logout`, { method: 'POST', cookie: current })).status).toBe(204)
    expect((await call(`${api}/practice/attempts`, { cookie: current })).status).toBe(401)
    expect((await call(`${api}/practice/attempts`, { cookie: other })).status).toBe(200)
  })

  it('ends every session of a suspended account and blocks its sign-in until reactivated', async () => {
    const staff = await owner()
    const browsers = [await session('alice'), await session('alice')]
    const { id } = await account(browsers[0]!)
    expect((await manage(staff.cookie, `/accounts/${id}/status`, 'PUT', { suspended: true })).status).toBe(204)
    for (const cookie of browsers) expect((await call(`${api}/practice/attempts`, { cookie })).status).toBe(401)
    expect((await signIn('alice')).succeeded).toBe(false)

    expect((await manage(staff.cookie, `/accounts/${id}/status`, 'PUT', { suspended: false })).status).toBe(204)
    for (const cookie of browsers) expect((await call(`${api}/practice/attempts`, { cookie })).status).toBe(401)
    expect((await account(await session('alice'))).id).toBe(id)
  })

  it('rejects sessions of a disabled account', async () => {
    const learner = await session('alice')
    await sql('UPDATE users SET disabled_at = ?', Date.now())
    expect((await call(`${api}/practice/attempts`, { cookie: learner })).status).toBe(401)
  })

  it('rejects expired sessions', async () => {
    const learner = await session('alice')
    await sql('UPDATE sessions SET expires_at = ?', Date.now() - 1)
    expect((await call(`${api}/practice/attempts`, { cookie: learner })).status).toBe(401)
    expect((await json(await call(`${api}/auth/session`, { cookie: learner }))).account).toBeNull()
  })
})
