import { env } from 'cloudflare:workers'
import { newId, passkeyLimits, type AccountSession, type Passkey } from '@testready/shared'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { addPasskey, api, call, claimLink, directSession, expectStatus, json, linkToken, openLink, passkeySignIn, providerSignIn } from './helpers/api'
import { count, sql } from './helpers/fixtures'
import { identityProvider, type IdentityClaims } from './helpers/identity-provider'
import { operator, organization, type TestOrganization } from './helpers/organizations'
import { TestPasskey } from './helpers/passkeys'
import { randomToken } from '../src/platform/crypto/digest'

const session = async (cookie?: string): Promise<AccountSession> => json(await call(`${api}/auth/session`, { cookie }))
const memberOf = async (cookie: string | undefined, org: TestOrganization) => (await json(await org.call({ cookie }, '/session'))).member
const join = (cookie: string, token: string) => call(`${api}/account/memberships`, { method: 'POST', cookie, body: { token } })
const methods = async (cookie: string): Promise<{ passkeys: Passkey[]; identities: { id: string; email: string | null; provider: string }[] }> =>
  json(await call(`${api}/account/sign-in-methods`, { cookie }))
const platformActions = async (target: string) => (await env.DB.prepare('SELECT action FROM platform_audit WHERE target_id = ? ORDER BY id').bind(target).all<{ action: string }>()).results.map(row => row.action)

/** A person who joined `org` through an invitation, with a passkey. */
async function joined(org: TestOrganization, name = 'Alice') {
  const { member, link } = await org.invite(org.owner, { name })
  const { response, passkey, cookie } = await claimLink(linkToken(link.url))
  await expectStatus(response, 204)
  return { member: member.id, passkey, cookie: cookie!, account: (await session(cookie)).account!.id }
}

describe('invitations', () => {
  it('admit a new person to the membership staff prepared, with an account the claim creates', async () => {
    const org = await organization('Northside')
    const readers = await org.group('Readers')
    const { member, link } = await org.invite(org.owner, { name: 'Alice Example', email: 'alice@example.test', groupIds: [readers] })
    expect(member).toMatchObject({ name: 'Alice Example', email: 'alice@example.test', status: 'invited', groupIds: [readers], linkExpiresAt: link.expiresAt })

    const read = await json((await openLink(linkToken(link.url))).response)
    expect(read.link).toEqual({ purpose: 'invitation', name: 'Alice Example', organization: 'Northside' })
    expect(read.options).toMatchObject({ user: { name: 'alice@example.test', displayName: 'Alice Example' } })

    const { response, cookie, passkey } = await claimLink(linkToken(link.url))
    await expectStatus(response, 204)
    expect(await session(cookie)).toMatchObject({ account: { name: 'Alice Example', operator: false }, memberships: [{ organization: { id: org.id, slug: org.slug, name: 'Northside' }, status: 'active' }] })
    expect(await memberOf(cookie, org)).toMatchObject({ id: member.id, email: 'alice@example.test' })
    expect((await org.audited()).map(entry => entry.action)).toEqual(['member.joined', 'member.invited', 'member.added_to_group', 'member.joined'])
    // The passkey made before the account existed signs in to it.
    expect((await session((await passkeySignIn(passkey)).cookie)).account).toMatchObject({ name: 'Alice Example' })
  })

  it('work once, until they expire, and only as the newest link of the membership', async () => {
    const org = await organization()
    const { member, link } = await org.invite(org.owner)
    const renew = async () => json(await org.call(org.owner, `/members/${member.id}/invitation`, 'POST'))
    const renewed = await renew()
    expect(await json((await openLink(linkToken(link.url))).response, 404)).toEqual({ error: 'link_invalid' })
    await sql('UPDATE invitation_links SET expires_at = ? WHERE member_id = ?', Date.now() - 1, member.id)
    expect((await openLink(linkToken(renewed.url))).response.status).toBe(404)
    const fresh = await renew()
    await expectStatus((await claimLink(linkToken(fresh.url))).response, 204)
    expect((await openLink(linkToken(fresh.url))).response.status).toBe(404)
    expect((await org.call(org.owner, `/members/${member.id}/invitation`, 'POST')).status).toBe(409)
  })

  it('answer a truncated or garbled link as an invalid link, so the join page offers no retry', async () => {
    const org = await organization()
    const token = linkToken((await org.invite(org.owner)).link.url)
    const { response, login } = await openLink(token)
    const { credential } = await TestPasskey.register((await json(response)).options)
    for (const garbled of [token.slice(0, -3), `${token}!`, '']) {
      expect(await json((await openLink(garbled)).response, 404), garbled).toEqual({ error: 'link_invalid' })
      const claim = await call(`${api}/auth/link/claim`, { method: 'POST', body: { token: garbled, name: 'Laptop', credential }, cookie: login })
      expect(await json(claim, 404), garbled).toEqual({ error: 'link_invalid' })
    }
  })

  it('refuse a passkey made for another site or another ceremony, create nothing, and stay usable', async () => {
    const org = await organization()
    const { member, link } = await org.invite(org.owner)
    const token = linkToken(link.url)
    const accounts = await count('SELECT COUNT(*) AS count FROM accounts')
    for (const fault of [{ origin: 'https://phish.example' }, { rpId: 'phish.example' }, { challenge: 'not-the-challenge' }, { absent: true }, { unverified: true }]) {
      expect(await json((await claimLink(token, fault)).response, 400), JSON.stringify(fault)).toEqual({ error: 'passkey_failed' })
    }
    const { credential } = await TestPasskey.register((await json((await openLink(token)).response)).options)
    // The ceremony is bound to the browser that read the link.
    expect(await json(await call(`${api}/auth/link/claim`, { method: 'POST', body: { token, name: 'Laptop', credential } }), 400)).toEqual({ error: 'passkey_failed' })
    expect(await count('SELECT COUNT(*) AS count FROM accounts')).toBe(accounts)
    expect(await count(`SELECT COUNT(*) AS count FROM memberships WHERE id = ? AND status = 'invited'`, member.id)).toBe(1)
    await expectStatus((await claimLink(token)).response, 204)
  })

  it('attach the account someone already has, so one sign-in opens both organizations', async () => {
    const [here, there] = [await organization('Here'), await organization('There')]
    const alice = await joined(here)
    const { member, link } = await there.invite(there.owner, { name: 'Alice at There' })
    expect(await json(await join(alice.cookie, linkToken(link.url)), 201)).toEqual({ organizationId: there.id })
    expect((await session(alice.cookie)).memberships.map(entry => entry.organization.name)).toEqual(['Here', 'There'])
    // Each organization knows its own member, by its own name.
    expect(await memberOf(alice.cookie, there)).toMatchObject({ id: member.id, name: 'Alice at There' })
    expect(await memberOf(alice.cookie, here)).toMatchObject({ id: alice.member, name: 'Alice' })
  })

  it('tell someone who already belongs, and stay unused for whom they were meant', async () => {
    const org = await organization()
    const alice = await joined(org)
    const { link } = await org.invite(org.owner, { name: 'Bob' })
    expect(await json(await join(alice.cookie, linkToken(link.url)), 409)).toEqual({ error: 'already_member' })
    expect(await json(await join(alice.cookie, randomToken()), 404)).toEqual({ error: 'link_invalid' })
    await expectStatus((await claimLink(linkToken(link.url))).response, 204)
  })

  it('admit nobody while the organization is suspended', async () => {
    const org = await organization()
    const { link } = await org.invite(org.owner)
    await sql(`UPDATE organizations SET status = 'suspended' WHERE id = ?`, org.id)
    expect((await openLink(linkToken(link.url))).response.status).toBe(404)
    expect((await org.call(org.owner, '/session')).status).toBe(404)
  })
})

describe('passkey sign-in', () => {
  it('signs in the account a passkey belongs to, once per challenge', async () => {
    const alice = await joined(await organization())
    const { response, cookie } = await passkeySignIn(alice.passkey)
    await expectStatus(response, 204)
    expect((await session(cookie)).account!.id).toBe(alice.account)

    const start = await call(`${api}/auth/passkey/options`, { method: 'POST' })
    const login = start.headers.getSetCookie().find(value => value.startsWith('__Host-testready_login='))!.split(';')[0]
    const credential = await alice.passkey.assert(await json(start))
    await expectStatus(call(`${api}/auth/passkey`, { method: 'POST', body: { credential }, cookie: login }), 204)
    expect(await json(await call(`${api}/auth/passkey`, { method: 'POST', body: { credential }, cookie: login }), 400)).toEqual({ error: 'sign_in_failed' })
  })

  it('refuses an unknown passkey, another site and a missing presence check alike', async () => {
    const org = await organization()
    const alice = await joined(org)
    const { options } = await json((await openLink(linkToken((await org.invite(org.owner)).link.url))).response)
    const { passkey: unknown } = await TestPasskey.register(options)
    expect(await json((await passkeySignIn(unknown)).response, 400)).toEqual({ error: 'sign_in_failed' })
    for (const fault of [{ origin: 'https://phish.example' }, { rpId: 'phish.example' }, { absent: true }, { unverified: true }]) {
      expect((await passkeySignIn(alice.passkey, fault)).response.status, JSON.stringify(fault)).toBe(400)
    }
  })

  it('signs out only the current session, and ends the one a browser had when it signs in again', async () => {
    const alice = await joined(await organization())
    const other = (await passkeySignIn(alice.passkey)).cookie!
    await expectStatus(call(`${api}/auth/logout`, { method: 'POST', cookie: other }), 204)
    expect((await session(other)).account).toBeNull()
    const { cookie } = await passkeySignIn(alice.passkey, {}, alice.cookie)
    expect((await session(alice.cookie)).account).toBeNull()
    expect((await session(cookie)).account!.id).toBe(alice.account)
  })
})

describe('the account', () => {
  it('adds, renames and removes passkeys, keeping one way to sign in', async () => {
    const alice = await joined(await organization())
    const options = await json(await call(`${api}/account/passkeys/options`, { method: 'POST', cookie: alice.cookie }))
    expect(options.excludeCredentials).toEqual([expect.objectContaining({ id: alice.passkey.id })])
    const laptop: Passkey = await json((await addPasskey(alice.cookie, '  Laptop  ')).response, 201)
    expect(laptop).toMatchObject({ name: 'Laptop', lastUsedAt: null, backedUp: false })
    const [first] = (await methods(alice.cookie)).passkeys
    const on = (id: string, method: string, body?: object, cookie = alice.cookie) => call(`${api}/account/passkeys/${id}`, { method, cookie, body })
    await expectStatus(on(laptop.id, 'PATCH', { name: 'Work laptop' }), 204)
    const { cookie: bob } = await directSession('bob')
    await expectStatus(on(laptop.id, 'DELETE', undefined, bob), 404)
    await expectStatus(on(laptop.id, 'PATCH', { name: 'Mine' }, bob), 404)
    await expectStatus(on(first!.id, 'DELETE'), 204)
    expect(await json(await on(laptop.id, 'DELETE'), 409)).toEqual({ error: 'last_sign_in_method' })
    expect((await methods(alice.cookie)).passkeys).toEqual([expect.objectContaining({ id: laptop.id, name: 'Work laptop' })])
    expect(await platformActions(alice.account)).toEqual(['account.passkey_added', 'account.passkey_added', 'account.passkey_removed'])

    await env.DB.batch(Array.from({ length: passkeyLimits.perAccount - 1 }, (_, index) => env.DB.prepare(`INSERT INTO passkeys
      (id, account_id, credential_id, public_key, counter, transports, backed_up, name, created_at) VALUES (?, ?, ?, 'key', 0, '[]', 0, 'Spare', 0)`).bind(newId(), alice.account, `spare-${index}`)))
    expect(await json((await addPasskey(alice.cookie, 'One too many')).response, 409)).toEqual({ error: 'passkey_limit' })
  })

  it('is deleted with every membership and its records, but not while an organization would lose its last owner', async () => {
    const [here, there] = [await organization(), await organization()]
    const alice = await joined(here)
    await there.member('unused')
    await expectStatus(join(alice.cookie, linkToken((await there.invite(there.owner)).link.url)), 201)
    await sql('INSERT INTO ai_daily_usage (organization_id, member_id, day, tokens) VALUES (?, ?, 1, 1)', here.id, alice.member)
    await expectStatus(call(`${api}/account`, { method: 'DELETE', cookie: alice.cookie }), 204)
    for (const [table, column, id] of [['accounts', 'id', alice.account], ['memberships', 'account_id', alice.account], ['sessions', 'account_id', alice.account], ['resources', 'id', alice.member], ['ai_daily_usage', 'member_id', alice.member]]) {
      expect(await count(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`, id!), table).toBe(0)
    }
    expect((await passkeySignIn(alice.passkey)).response.status).toBe(400)

    expect(await json(await call(`${api}/account`, { method: 'DELETE', cookie: here.owner.cookie }), 409)).toEqual({ error: 'last_owner' })
    expect((await session(here.owner.cookie)).account).not.toBeNull()
    await here.give((await here.member('second')).id, 'owner')
    await expectStatus(call(`${api}/account`, { method: 'DELETE', cookie: here.owner.cookie }), 204)
  })

  it('shows a visitor the name, languages and registration of an organization, and nothing else', async () => {
    const org = await organization('Public Name')
    expect(await json(await call(`${api}/auth/organizations/${org.slug}`))).toEqual({
      organization: { id: org.id, slug: org.slug, name: 'Public Name' }, registration: { open: false, domains: [] },
      languages: { enabled: expect.arrayContaining(['en', 'zh']), default: 'en', content: 'en' },
    })
    expect((await call(`${api}/auth/organizations/nowhere`)).status).toBe(404)
    for (const path of ['/session', '/members']) expect((await org.call({}, path)).status).toBe(401)
  })
})

describe('sign-in providers', () => {
  beforeEach(() => identityProvider.offer())

  it('claim an invitation, then sign the person in to the same account on any computer', async () => {
    const subject = `alice-${newId()}`
    expect((await session()).providers).toEqual([{ id: identityProvider.id, name: 'Campus' }])
    const org = await organization()
    const { member, link } = await org.invite(org.owner)
    const first = await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url), returnTo: '/', claims: { email: 'alice@campus.test' } })
    expect(first).toMatchObject({ result: 'joined', to: '/' })
    expect((await memberOf(first.cookie, org)).id).toBe(member.id)
    const elsewhere = await providerSignIn(subject)
    expect(elsewhere).toMatchObject({ result: 'signed_in', to: '/my-practice' })
    expect((await session(elsewhere.cookie)).account!.id).toBe((await session(first.cookie)).account!.id)
    expect((await methods(elsewhere.cookie!)).identities).toEqual([expect.objectContaining({ provider: 'Campus', email: 'alice@campus.test' })])
  })

  it('join a second organization with the account an identity already has', async () => {
    const subject = `alice-${newId()}`
    const [here, there] = [await organization(), await organization()]
    const first = await providerSignIn(subject, { purpose: 'claim', token: linkToken((await here.invite(here.owner)).link.url) })
    const second = await providerSignIn(subject, { purpose: 'claim', token: linkToken((await there.invite(there.owner)).link.url) })
    expect(second.result).toBe('joined')
    expect((await session(second.cookie)).memberships).toHaveLength(2)
    expect((await session(second.cookie)).account!.id).toBe((await session(first.cookie)).account!.id)
    const spare = linkToken((await here.invite(here.owner)).link.url)
    expect(await providerSignIn(subject, { purpose: 'claim', token: spare })).toMatchObject({ result: 'already_member', cookie: expect.any(String) })
    expect((await openLink(spare)).response.status).toBe(200)
  })

  it('refuse a stranger, and a forged, replayed or misdirected answer from the provider', async () => {
    const subject = `alice-${newId()}`
    expect(await providerSignIn('stranger')).toMatchObject({ result: 'not_linked', cookie: undefined })
    const org = await organization()
    await providerSignIn(subject, { purpose: 'claim', token: linkToken((await org.invite(org.owner)).link.url) })
    for (const claims of [{ nonce: 'wrong' }, { aud: 'another-client' }, { tamper: true }]) {
      expect((await providerSignIn(subject, { claims })).result, JSON.stringify(claims)).toBe('failed')
    }
    const first = await providerSignIn(subject)
    expect(first.result).toBe('signed_in')
    expect((await call(first.callbackPath)).headers.get('Location')).toMatch(/\/#\/signed-in\?result=failed&to=%2F$/)
  })

  it('link from Settings to the signed-in account only, once per identity', async () => {
    const subject = `alice-${newId()}`
    const [alice, bob] = [await directSession('alice'), await directSession('bob')]
    expect(await providerSignIn(subject, { purpose: 'link', cookie: alice.cookie, returnTo: '/mine/settings' })).toMatchObject({ result: 'linked', to: '/mine/settings' })
    expect((await providerSignIn(subject, { purpose: 'link', cookie: alice.cookie })).result).toBe('linked')
    expect((await providerSignIn(subject, { purpose: 'link', cookie: bob.cookie })).result).toBe('already_linked')
    expect((await methods(bob.cookie)).identities).toEqual([])
    const { identities: [identity] } = await methods(alice.cookie)
    expect(await json(await call(`${api}/account/identities/${identity!.id}`, { method: 'DELETE', cookie: alice.cookie }), 409)).toEqual({ error: 'last_sign_in_method' })

    const start = (body: object) => call(`${api}/auth/provider/start`, { method: 'POST', body: { provider: identityProvider.id, returnTo: '/', ...body } })
    expect((await start({ purpose: 'link' })).status).toBe(401)
    for (const token of [randomToken(), 'not-a-link-token']) expect(await json(await start({ purpose: 'claim', token }), 404)).toEqual({ error: 'link_invalid' })
    for (const body of [{ purpose: 'sign_in', token: randomToken() }, { purpose: 'register' }, { purpose: 'sign_in', organization: newId() }]) expect((await start(body)).status, JSON.stringify(body)).toBe(400)
    expect((await start({ purpose: 'sign_in', provider: newId() })).status).toBe(404)
    for (const returnTo of ['//phish.example', 'https://phish.example', 'settings', '/a b']) expect((await start({ purpose: 'sign_in', returnTo })).status, returnTo).toBe(400)
  })

  it('register people in an organization that lets them, for a verified email in its domains', async () => {
    const org = await organization()
    const closed = await organization()
    const newcomers = await org.group('Newcomers')
    const register = (subject: string, claims: IdentityClaims, organizationId = org.id) => providerSignIn(subject, { purpose: 'register', organization: organizationId, claims })
    const nova = `nova-${newId()}`
    const verified = { email: 'Nova@Campus.test', email_verified: true, name: 'Nova Example' }
    expect(await register(nova, verified)).toMatchObject({ result: 'not_linked', cookie: undefined })
    await sql(`UPDATE organization_settings SET registration = 1, allowed_domains = '["campus.test"]', registration_group_id = ? WHERE organization_id = ?`, newcomers, org.id)
    for (const claims of [{ email: 'x@elsewhere.test', email_verified: true }, { email: 'x@campus.test', email_verified: false }, { email: 'x@campus.test' }]) {
      expect((await register('outsider', claims)).result, JSON.stringify(claims)).toBe('not_linked')
    }
    expect(await count('SELECT COUNT(*) AS count FROM auth_identities WHERE subject = ?', 'outsider')).toBe(0)

    const registered = await register(nova, verified)
    expect(registered.result).toBe('registered')
    const member = await memberOf(registered.cookie, org)
    expect(member).toMatchObject({ name: 'Nova Example', email: 'Nova@Campus.test' })
    expect(await count('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ? AND member_id = ?', newcomers, member.id)).toBe(1)
    expect((await org.audited()).at(-1)).toMatchObject({ action: 'member.registered', actor: member.id })
    expect((await register(nova, verified)).result).toBe('already_member')
    // With no domains anyone may join, and an email the provider did not verify is neither needed nor kept.
    await sql(`UPDATE organization_settings SET allowed_domains = '[]' WHERE organization_id = ?`, org.id)
    const anyone = await register(`anyone-${newId()}`, { email: 'claimed@campus.test', email_verified: false })
    expect(anyone.result).toBe('registered')
    expect(await memberOf(anyone.cookie, org)).toMatchObject({ name: 'Campus', email: null })
    await sql(`UPDATE organization_settings SET allowed_domains = '["campus.test"]' WHERE organization_id = ?`, org.id)
    // Another member's email is never taken over; and one organization letting people in says nothing of another.
    const twin = await register(`twin-${newId()}`, { email: 'nova@campus.test', email_verified: true })
    expect(await memberOf(twin.cookie, org)).toMatchObject({ name: 'nova@campus.test', email: null })
    expect((await register(nova, verified, closed.id)).result).toBe('not_linked')
  })

  it('are managed by operators, with secrets kept back and the redirect URI to register', async () => {
    const { cookie } = await operator()
    const org = await organization()
    const save = (who: string, id: string, body: object) => call(`${api}/platform/sign-in-providers/${id}`, { cookie: who, method: 'PUT',
      body: { name: 'Campus two', issuer: identityProvider.issuer, clientId: 'second-client', clientSecret: 'second-secret', emailsVerified: false, revision: null, ...body } })
    const listed = async () => json(await call(`${api}/platform/sign-in-providers`, { cookie }))
    // The provider is offered to every test in the file: it is offered afresh once this test has changed it.
    onTestFinished(async () => { await sql('DELETE FROM sign_in_providers') })
    const settings = await listed()
    expect(settings).toEqual({ redirectUri: `${env.APP_ORIGIN}/api/v1/auth/provider/callback`,
      providers: [{ id: identityProvider.id, name: 'Campus', issuer: identityProvider.issuer, clientId: identityProvider.clientId, emailsVerified: false, revision: 0 }] })
    // An organization's owner is no operator.
    for (const response of [await save(org.owner.cookie, newId(), {}), await call(`${api}/platform/sign-in-providers`, { cookie: org.owner.cookie })]) expect(response.status).toBe(403)
    expect(await json(await save(cookie, newId(), {}), 409)).toEqual({ error: 'sign_in_provider_taken' })
    expect(await json(await save(cookie, newId(), { issuer: 'https://unknown.example.test' }), 400)).toEqual({ error: 'sign_in_provider_unreachable' })
    for (const body of [{ issuer: 'http://id.example.test' }, { issuer: 'https://unknown.example.test', clientSecret: null }]) expect((await save(cookie, newId(), body)).status).toBe(400)
    const change = { name: 'Campus ID', clientId: identityProvider.clientId, clientSecret: null, revision: 0 }
    expect(await json(await save(cookie, identityProvider.id, change))).toMatchObject({ name: 'Campus ID', revision: 1 })
    expect((await save(cookie, identityProvider.id, change)).status).toBe(409)
    // A change keeps the secret, so sign-in still works after renaming.
    const subject = `alice-${newId()}`
    expect((await providerSignIn(subject, { purpose: 'claim', token: linkToken((await org.invite(org.owner)).link.url) })).result).toBe('joined')
    // Removing a provider pauses its sign-ins and keeps the links; offering the same issuer again restores them.
    await expectStatus(call(`${api}/platform/sign-in-providers/${identityProvider.id}`, { cookie, method: 'DELETE' }), 204)
    expect((await session()).providers).toEqual([])
    await identityProvider.offer()
    expect((await providerSignIn(subject)).result).toBe('signed_in')
  })
})
