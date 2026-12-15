import { env } from 'cloudflare:workers'
import { accountLinkLimits, newId, passkeyLimits, type AccountLink, type Invitation, type Passkey } from '@testready/shared'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import {
  account, addPasskey, api, call, claimLink, expectStatus, invitedAccount, json, linkToken, manage, openLink, passkeySignIn, providerSignIn, session,
} from './helpers/api'
import { auditActions, auditEvents, count, group, owner, signedIn, sql, unique } from './helpers/fixtures'
import { seedModelProfile } from './helpers/ai'
import { identityProvider, type IdentityClaims } from './helpers/identity-provider'
import { TestPasskey } from './helpers/passkeys'
import { randomToken } from '../src/platform/digest'

const invite = (cookie: string, body: { name: string; email?: string | null; groupIds?: string[] }) =>
  manage(cookie, '/accounts', 'POST', { email: null, groupIds: [], ...body })
const invited = async (cookie: string, name = 'Alice', body: { email?: string | null; groupIds?: string[] } = {}): Promise<Invitation> =>
  json(await invite(cookie, { name, ...body }), 201)
const directoryStatus = async (cookie: string, id: string) =>
  (await json(await manage(cookie, `/accounts?q=${id}`))).accounts.find((row: { id: string }) => row.id === id)?.status
const attempts = (cookie: string | undefined) => call(`${api}/practice/attempts`, { cookie })
/** An email no other account of the file's shared database has. */
const newEmail = (name: string) => `${unique(name)}@example.test`

/** A person who joined through an invitation: their account id, passkey and session cookie. */
async function joined(staff: string, name = 'Alice', body: { email?: string | null; groupIds?: string[] } = {}) {
  const { account: { id }, link } = await invited(staff, name, body)
  const { response, passkey, cookie } = await claimLink(linkToken(link.url))
  await expectStatus(response, 204)
  return { id, passkey, cookie: cookie! }
}

describe('invitations', () => {
  it('admit a person with the groups staff chose, once they claim the link with a passkey', async () => {
    const staff = await owner()
    const readers = await group(unique('Readers'), ['practice.view'])
    const email = newEmail('alice')
    const { account: invitee, link } = await invited(staff.cookie, 'Alice Example', { email, groupIds: [readers] })
    expect(invitee).toMatchObject({ name: 'Alice Example', email, status: 'invited', groupIds: [readers], linkExpiresAt: link.expiresAt })
    expect(link.url).toMatch(new RegExp(`^${env.APP_ORIGIN}/#/join/[A-Za-z0-9_-]{43}$`))

    const { response } = await openLink(linkToken(link.url))
    const read = await json(response)
    expect(read.link).toEqual({ name: 'Alice Example', purpose: 'invitation' })
    expect(read.options).toMatchObject({ rp: { id: new URL(env.APP_ORIGIN).hostname }, user: { name: email, displayName: 'Alice Example' } })

    const { response: claimed, cookie } = await claimLink(linkToken(link.url))
    await expectStatus(claimed, 204)
    expect(await account(cookie!)).toMatchObject({ id: invitee.id, name: 'Alice Example', permissions: ['practice.view'] })
    expect((await call(`${api}/catalog/sets`, { cookie })).status).toBe(200)
    const [listed] = (await json(await manage(staff.cookie, `/accounts?status=active&q=${encodeURIComponent(email)}`))).accounts.filter((row: { id: string }) => row.id === invitee.id)
    expect(listed).toMatchObject({ status: 'active', linkExpiresAt: null })
    expect(await auditActions(staff.cookie, { joins: true })).toEqual(expect.arrayContaining(['account.invited', 'group.member_added', 'account.joined']))
  })

  it('work once, until they expire, and only as the newest link of their account', async () => {
    const staff = await owner()
    const { account: { id }, link } = await invited(staff.cookie)
    const renewed: AccountLink = await json(await manage(staff.cookie, `/accounts/${id}/invitation`, 'POST'))
    expect(await json((await openLink(linkToken(link.url))).response, 404)).toEqual({ error: 'link_invalid' })

    await sql('UPDATE account_links SET expires_at = ? WHERE user_id = ?', Date.now() - 1, id)
    expect((await openLink(linkToken(renewed.url))).response.status).toBe(404)
    const fresh: AccountLink = await json(await manage(staff.cookie, `/accounts/${id}/invitation`, 'POST'))
    await expectStatus((await claimLink(linkToken(fresh.url))).response, 204)
    expect(await json((await openLink(linkToken(fresh.url))).response, 404)).toEqual({ error: 'link_invalid' })
    expect(await count('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?', id)).toBe(1)
  })

  it('answer a truncated or garbled link as an invalid link, so the join page offers no retry', async () => {
    const { token } = await invitedAccount('carol')
    const { response, login } = await openLink(token)
    const { credential } = await TestPasskey.register((await json(response)).options)
    for (const garbled of [token.slice(0, -3), `${token}!`, '']) {
      expect(await json((await openLink(garbled)).response, 404), garbled).toEqual({ error: 'link_invalid' })
      const claim = await call(`${api}/auth/link/claim`, { method: 'POST', body: { token: garbled, name: 'Laptop', credential }, cookie: login })
      expect(await json(claim, 404), garbled).toEqual({ error: 'link_invalid' })
    }
  })

  it('refuse a passkey made for another site or another ceremony, and keep the link usable', async () => {
    const { token } = await invitedAccount('alice')
    for (const fault of [{ origin: 'https://phish.example' }, { rpId: 'phish.example' }, { challenge: 'not-the-challenge' }, { absent: true }, { unverified: true }]) {
      expect(await json((await claimLink(token, fault)).response, 400), JSON.stringify(fault)).toEqual({ error: 'passkey_failed' })
    }
    const { options } = await json((await openLink(token)).response)
    const { credential } = await TestPasskey.register(options)
    // The ceremony is bound to the browser that read the link.
    expect(await json(await call(`${api}/auth/link/claim`, { method: 'POST', body: { token, name: 'Laptop', credential } }), 400)).toEqual({ error: 'passkey_failed' })
    await expectStatus((await claimLink(token)).response, 204)
  })

  it('are revoked by deleting the invited account, which leaves no sign-in behind', async () => {
    const staff = await owner()
    const email = newEmail('alice')
    const { account: { id }, link } = await invited(staff.cookie, 'Alice', { email })
    await expectStatus(manage(staff.cookie, `/accounts/${id}/invitation`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM users WHERE id = ?', id)).toBe(0)
    expect((await openLink(linkToken(link.url))).response.status).toBe(404)
    await expectStatus(manage(staff.cookie, `/accounts/${id}/invitation`, 'DELETE'), 404)
    expect(await auditActions(staff.cookie)).toContain('account.invitation_revoked')
    // The email is free again.
    await invited(staff.cookie, 'Alice again', { email: email.toUpperCase() })
  })

  it('need the invite grant, enrollment authority for each group, and an unused email', async () => {
    const staff = await owner()
    const cohort = await group(unique('Cohort'))
    const inviter = await signedIn('inviter', { role: 'manager', management: ['accounts.read', 'accounts.invite'] })
    const enroller = await signedIn('enroller', { role: 'manager', management: ['accounts.read', 'accounts.invite', 'groups.read', 'groups.members.write'] })
    const reader = await signedIn('reader', { role: 'manager', management: ['accounts.read'] })
    expect(await json(await invite(reader.cookie, { name: 'Bob' }), 403)).toEqual({ error: 'not_allowed' })
    expect((await invite(inviter.cookie, { name: 'Bob', groupIds: [cohort] })).status).toBe(409)
    const bob = newEmail('bob')
    await invited(inviter.cookie, 'Bob', { email: bob })
    expect(await json(await invite(enroller.cookie, { name: 'Bob', email: bob.toUpperCase(), groupIds: [cohort] }), 409)).toEqual({ error: 'email_taken' })
    const { account } = await invited(enroller.cookie, 'Carol', { groupIds: [cohort] })
    // Without the site-wide roster grant the directory withholds memberships, but the invitation made one.
    expect(account.groupIds).toBeNull()
    expect(await count('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ? AND user_id = ?', cohort, account.id)).toBe(1)
    expect((await invite(staff.cookie, { name: 'Dan', email: 'not an email' })).status).toBe(400)
    // An invited account is no one to manage yet: it cannot be suspended, only revoked.
    await expectStatus(manage(staff.cookie, `/accounts/${account.id}/status`, 'PUT', { suspended: true }), 409)
  })

  it('let staff enroll an invited learner in groups before they first sign in', async () => {
    const staff = await owner()
    const cohort = await group(unique('Cohort'), ['practice.view'])
    const email = newEmail('alice')
    const { account: { id }, link } = await invited(staff.cookie, 'Alice', { email })
    await expectStatus(manage(staff.cookie, `/groups/${cohort}/members`, 'POST', { account: email }), 204)
    const { cookie } = await claimLink(linkToken(link.url))
    expect(await account(cookie!)).toMatchObject({ id, permissions: ['practice.view'] })
  })
})

describe('passkey sign-in', () => {
  it('signs in the account a passkey belongs to, once per challenge', async () => {
    const staff = await owner()
    const alice = await joined(staff.cookie)
    const { response, cookie } = await passkeySignIn(alice.passkey)
    await expectStatus(response, 204)
    expect((await account(cookie!)).id).toBe(alice.id)

    const start = await call(`${api}/auth/passkey/options`, { method: 'POST' })
    const login = start.headers.getSetCookie().find(value => value.startsWith('__Host-testready_login='))!.split(';')[0]
    const credential = await alice.passkey.assert(await json(start))
    await expectStatus(call(`${api}/auth/passkey`, { method: 'POST', body: { credential }, cookie: login }), 204)
    expect(await json(await call(`${api}/auth/passkey`, { method: 'POST', body: { credential }, cookie: login }), 400)).toEqual({ error: 'sign_in_failed' })
  })

  it('refuses an unknown passkey, another site and a missing presence check alike', async () => {
    const staff = await owner()
    const alice = await joined(staff.cookie)
    const { options } = await json((await openLink((await invitedAccount('stranger')).token)).response)
    const { passkey: unknown } = await TestPasskey.register(options)
    expect(await json((await passkeySignIn(unknown)).response, 400)).toEqual({ error: 'sign_in_failed' })
    for (const fault of [{ origin: 'https://phish.example' }, { rpId: 'phish.example' }, { absent: true }, { unverified: true }]) {
      expect((await passkeySignIn(alice.passkey, fault)).response.status, JSON.stringify(fault)).toBe(400)
    }
  })

  it('records when a passkey was used and keeps signing in with a synced passkey', async () => {
    const { token } = await invitedAccount('alice')
    const { passkey, cookie } = await claimLink(token, { name: 'Phone', synced: true })
    await expectStatus((await passkeySignIn(passkey)).response, 204)
    await expectStatus((await passkeySignIn(passkey)).response, 204)
    const [listed]: Passkey[] = (await json(await call(`${api}/account/sign-in-methods`, { cookie }))).passkeys
    expect(listed).toMatchObject({ name: 'Phone', backedUp: true, lastUsedAt: expect.any(Number) })
  })

  it('says whether the account has a model for AI help, as the tutor resolves it', async () => {
    // A site with no default profile, as the schema starts; the site's default is put back afterwards.
    const previous = await env.DB.prepare('SELECT active_profile AS profile FROM hosted_ai_settings').first<string | null>('profile')
    await sql('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = NULL')
    onTestFinished(async () => { await sql('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = ?', previous) })
    const alice = await signedIn('alice')
    expect((await account(alice.cookie)).tutorModel).toBeNull()
    await seedModelProfile('openai/gpt-4o', 'openrouter')
    expect((await account(alice.cookie)).tutorModel).toEqual({ acceptsImages: true })
  })

  it('starts a new account without permissions', async () => {
    const alice = await session('alice')
    expect((await account(alice)).permissions).toEqual([])
    expect((await json(await attempts(alice))).attempts).toEqual([])
    expect((await call(`${api}/catalog/sets`, { cookie: alice })).status).toBe(403)
  })
})

describe('recovery', () => {
  it('lets account support give a learner a new passkey, replacing the lost ones', async () => {
    const staff = await owner()
    const support = await signedIn('support', { role: 'manager', management: ['accounts.read', 'accounts.recovery.write', 'audit.view'] })
    const alice = await joined(staff.cookie)
    const recovery: AccountLink = await json(await manage(support.cookie, `/accounts/${alice.id}/recovery`, 'POST', { removeSignInMethods: true }))
    expect((await attempts(alice.cookie)).status).toBe(401)
    expect((await passkeySignIn(alice.passkey)).response.status).toBe(400)
    expect(recovery.expiresAt).toBeLessThanOrEqual(Date.now() + accountLinkLimits.recoveryMs)
    expect((await json((await openLink(linkToken(recovery.url))).response)).link).toEqual({ name: 'Alice', purpose: 'recovery' })
    const { response, passkey, cookie } = await claimLink(linkToken(recovery.url))
    await expectStatus(response, 204)
    expect((await account(cookie!)).id).toBe(alice.id)
    await expectStatus((await passkeySignIn(passkey)).response, 204)
    const actions = await auditActions(support.cookie)
    expect(actions).toEqual(expect.arrayContaining(['account.sign_in_methods_removed', 'account.link_issued', 'account.recovered']))
  })

  it('reaches only learners for delegated staff, and never owners or the wrong kind of link', async () => {
    const staff = await owner('owner', { passkey: true })
    const support = await signedIn('support', { role: 'manager', management: ['accounts.read', 'accounts.recovery.write', 'accounts.invite'], passkey: true })
    const colleague = await signedIn('colleague', { role: 'manager', passkey: true })
    const alice = await joined(staff.cookie)
    const { account: pending } = await invited(staff.cookie, 'Bob')
    const recover = (cookie: string, target: string, removeSignInMethods = false) =>
      manage(cookie, `/accounts/${target}/recovery`, 'POST', { removeSignInMethods })
    for (const target of [colleague.id, staff.id, support.id]) await expectStatus(recover(support.cookie, target, true), 404)
    expect(await count('SELECT COUNT(*) AS count FROM passkeys WHERE user_id IN (?, ?, ?)', colleague.id, staff.id, support.id)).toBe(3)
    await expectStatus(recover(support.cookie, pending.id), 404)
    await expectStatus(manage(support.cookie, `/accounts/${alice.id}/invitation`, 'POST'), 404)
    await expectStatus(manage(support.cookie, `/accounts/${alice.id}/invitation`, 'DELETE'), 404)
    await expectStatus(recover(staff.cookie, colleague.id), 200)
    const inviter = await signedIn('inviter', { role: 'manager', management: ['accounts.read', 'accounts.invite'] })
    expect(await json(await recover(inviter.cookie, alice.id), 403)).toEqual({ error: 'not_allowed' })
  })
})

describe('sign-in methods in Settings', () => {
  it('offers to register a new passkey, excluding the ones the account has', async () => {
    const staff = await owner()
    const alice = await joined(staff.cookie)
    const options = await json(await call(`${api}/account/passkeys/options`, { method: 'POST', cookie: alice.cookie }))
    expect(options.excludeCredentials).toEqual([expect.objectContaining({ id: alice.passkey.id })])
  })

  it('adds a passkey through a ceremony bound to the browser, up to the limit', async () => {
    const alice = await session('alice')
    const laptop: Passkey = await json((await addPasskey(alice, '  Laptop  ')).response, 201)
    expect(laptop).toMatchObject({ name: 'Laptop', lastUsedAt: null, backedUp: false })
    let { passkeys }: { passkeys: Passkey[] } = await json(await call(`${api}/account/sign-in-methods`, { cookie: alice }))
    expect(passkeys.map(passkey => passkey.name)).toEqual(['Test passkey', 'Laptop'])

    await expectStatus(call(`${api}/account/passkeys/${laptop.id}`, { method: 'PATCH', cookie: alice, body: { name: 'Work laptop' } }), 204)
    await expectStatus(call(`${api}/account/passkeys/${passkeys[0]!.id}`, { method: 'DELETE', cookie: alice }), 204)
    expect(await json(await call(`${api}/account/passkeys/${laptop.id}`, { method: 'DELETE', cookie: alice }), 409)).toEqual({ error: 'last_sign_in_method' })
    ;({ passkeys } = await json(await call(`${api}/account/sign-in-methods`, { cookie: alice })))
    expect(passkeys).toEqual([expect.objectContaining({ id: laptop.id, name: 'Work laptop' })])

    const bob = await session('bob')
    await expectStatus(call(`${api}/account/passkeys/${laptop.id}`, { method: 'DELETE', cookie: bob }), 404)
    await expectStatus(call(`${api}/account/passkeys/${laptop.id}`, { method: 'PATCH', cookie: bob, body: { name: 'Mine' } }), 404)

    const { id } = await account(alice)
    await env.DB.batch(Array.from({ length: passkeyLimits.perAccount - 1 }, (_, index) => env.DB.prepare(`INSERT INTO passkeys
      (id, user_id, credential_id, public_key, counter, transports, backed_up, name, created_at) VALUES (?, ?, ?, 'key', 0, '[]', 0, 'Spare', 0)`)
      .bind(newId(), id, `spare-${index}`)))
    expect(await json((await addPasskey(alice, 'One too many')).response, 409)).toEqual({ error: 'passkey_limit' })
    expect(await auditActions((await owner()).cookie)).toEqual(expect.arrayContaining(['account.passkey_added', 'account.passkey_removed']))
  })
})

describe('sessions', () => {
  it('signs out only the current session', async () => {
    const [current, other] = [await session('alice'), await session('alice')]
    expect((await call(`${api}/auth/logout`, { method: 'POST', cookie: current })).status).toBe(204)
    expect((await attempts(current)).status).toBe(401)
    expect((await attempts(other)).status).toBe(200)
  })

  it('revokes the previous session when the browser signs in again', async () => {
    const staff = await owner()
    const alice = await joined(staff.cookie)
    const { response } = await passkeySignIn(alice.passkey, {}, alice.cookie)
    await expectStatus(response, 204)
    expect((await attempts(alice.cookie)).status).toBe(401)
  })

  it('ends every session of a suspended account and blocks its sign-in until reactivated', async () => {
    const staff = await owner()
    const alice = await joined(staff.cookie)
    const second = (await passkeySignIn(alice.passkey)).cookie
    await expectStatus(manage(staff.cookie, `/accounts/${alice.id}/status`, 'PUT', { suspended: true }), 204)
    for (const cookie of [alice.cookie, second]) expect((await attempts(cookie)).status).toBe(401)
    expect(await count('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?', alice.id)).toBe(0)
    expect((await passkeySignIn(alice.passkey)).response.status).toBe(400)
    const recovery = await manage(staff.cookie, `/accounts/${alice.id}/recovery`, 'POST', { removeSignInMethods: false })
    expect(recovery.status).toBe(404)

    await expectStatus(manage(staff.cookie, `/accounts/${alice.id}/status`, 'PUT', { suspended: false }), 204)
    for (const cookie of [alice.cookie, second]) expect((await attempts(cookie)).status).toBe(401)
    const { cookie } = await passkeySignIn(alice.passkey)
    expect((await account(cookie!)).id).toBe(alice.id)
  })
})

describe('sign-in providers', () => {
  beforeEach(() => identityProvider.offer())
  const identities = async (cookie: string) => (await json(await call(`${api}/account/sign-in-methods`, { cookie }))).identities
  const signInSettings = async (cookie: string) => json(await manage(cookie, '/site/sign-in'))
  const saveSignIn = (cookie: string, body: object) => manage(cookie, '/site/sign-in', 'PUT', body)

  /**
   * Who may register, as the owner of `cookie` reads it, put back when the test finishes, since every test in the file
   * shares the one setting.
   */
  async function restoredSignIn(cookie: string) {
    const { registration, allowedDomains, registrationGroupId, revision } = await signInSettings(cookie)
    onTestFinished(async () => {
      await expectStatus(saveSignIn(cookie, { registration, allowedDomains, registrationGroupId, revision: (await signInSettings(cookie)).revision }), 200)
    })
    return { registration, allowedDomains, registrationGroupId, revision }
  }

  it('are offered to every visitor by id and name, with registration closed until the owner opens it', async () => {
    expect((await json(await call(`${api}/auth/session`))).site.signIn)
      .toEqual({ providers: [{ id: identityProvider.id, name: 'Campus' }], registration: false, allowedDomains: [] })
  })

  it('claim an invitation, then sign the person in to the same account on any computer', async () => {
    const subject = `alice-${newId()}`
    const staff = await owner()
    const { account: invitee, link } = await invited(staff.cookie, 'Alice', { email: 'alice@example.test' })
    const joinedIn = await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url), returnTo: '/', claims: { email: 'alice@campus.test' } })
    expect(joinedIn).toMatchObject({ result: 'joined', to: '/' })
    expect(await account(joinedIn.cookie!)).toMatchObject({ id: invitee.id, name: 'Alice' })
    expect((await openLink(linkToken(link.url))).response.status).toBe(404)

    const elsewhere = await providerSignIn(subject)
    expect(elsewhere).toMatchObject({ result: 'signed_in', to: '/my-practice' })
    expect((await account(elsewhere.cookie!)).id).toBe(invitee.id)
    expect(await identities(elsewhere.cookie!)).toEqual([expect.objectContaining({ providerId: identityProvider.id, provider: 'Campus', email: 'alice@campus.test', lastUsedAt: expect.any(Number) })])
    expect(await auditActions(staff.cookie, { joins: true })).toEqual(expect.arrayContaining(['account.identity_linked', 'account.joined']))
  })

  it('sign in no one whose identity is linked to no active account', async () => {
    const subject = `alice-${newId()}`
    expect(await providerSignIn('stranger')).toMatchObject({ result: 'not_linked', cookie: undefined })
    const staff = await owner()
    const { account: invitee, link } = await invited(staff.cookie)
    await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url) })
    await expectStatus(manage(staff.cookie, `/accounts/${invitee.id}/status`, 'PUT', { suspended: true }), 204)
    expect(await providerSignIn(subject)).toMatchObject({ result: 'failed', cookie: undefined })
  })

  it('refuse a forged, replayed or misdirected answer from the provider', async () => {
    const subject = `alice-${newId()}`
    const staff = await owner()
    const { link } = await invited(staff.cookie)
    await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url) })
    for (const claims of [{ nonce: 'wrong' }, { aud: 'another-client' }, { tamper: true }]) {
      expect((await providerSignIn(subject, { claims })).result, JSON.stringify(claims)).toBe('failed')
    }
    const first = await providerSignIn(subject)
    expect(first.result).toBe('signed_in')
    const replay = await call(first.callbackPath)
    expect(replay.headers.get('Location')).toMatch(/\/#\/signed-in\?result=failed&to=%2F$/)
  })

  it('link from Settings to the signed-in account only, once per identity', async () => {
    const subject = `alice-${newId()}`
    const alice = await session('alice')
    expect(await providerSignIn(subject, { purpose: 'link', cookie: alice, returnTo: '/mine/settings' })).toMatchObject({ result: 'linked', to: '/mine/settings' })
    expect(await providerSignIn(subject, { purpose: 'link', cookie: alice })).toMatchObject({ result: 'linked' })
    const bob = await session('bob')
    expect(await providerSignIn(subject, { purpose: 'link', cookie: bob })).toMatchObject({ result: 'already_linked' })
    expect(await identities(bob)).toEqual([])
    expect((await account((await providerSignIn(subject)).cookie!)).id).toBe((await account(alice)).id)
    const start = (body: object) => call(`${api}/auth/provider/start`, { method: 'POST', body: { provider: identityProvider.id, returnTo: '/', ...body } })
    expect(await json(await start({ purpose: 'link' }), 401)).toEqual({ error: 'sign_in_required' })
    expect(await json(await start({ purpose: 'claim', token: randomToken() }), 404)).toEqual({ error: 'link_invalid' })
    expect(await json(await start({ purpose: 'claim', token: 'not-a-link-token' }), 404)).toEqual({ error: 'link_invalid' })
    expect(await json(await start({ purpose: 'sign_in', token: randomToken() }), 400)).toEqual({ error: 'invalid_request' })
    expect((await start({ purpose: 'sign_in', provider: newId() })).status).toBe(404)
    for (const returnTo of ['//phish.example', 'https://phish.example', 'settings', '/a b']) expect((await start({ purpose: 'sign_in', returnTo })).status, returnTo).toBe(400)
  })

  it('keep an account with at least one way to sign in, and leave with staff recovery', async () => {
    const subject = `alice-${newId()}`
    const staff = await owner()
    const support = await signedIn('support', { role: 'manager', management: ['accounts.read', 'accounts.recovery.write'] })
    const { account: invitee, link } = await invited(staff.cookie)
    const { cookie } = await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url) })
    const [identity] = await identities(cookie!)
    expect(await json(await call(`${api}/account/identities/${identity.id}`, { method: 'DELETE', cookie }), 409)).toEqual({ error: 'last_sign_in_method' })

    const passkey: Passkey = await json((await addPasskey(cookie!)).response, 201)
    await expectStatus(call(`${api}/account/identities/${identity.id}`, { method: 'DELETE', cookie }), 204)
    expect(await json(await call(`${api}/account/passkeys/${passkey.id}`, { method: 'DELETE', cookie }), 409)).toEqual({ error: 'last_sign_in_method' })
    expect(await providerSignIn(subject)).toMatchObject({ result: 'not_linked' })

    await providerSignIn(subject, { purpose: 'link', cookie })
    await expectStatus(manage(support.cookie, `/accounts/${invitee.id}/recovery`, 'POST', { removeSignInMethods: true }), 200)
    expect(await count('SELECT COUNT(*) AS count FROM auth_identities WHERE user_id = ?', invitee.id)).toBe(0)
    expect(await providerSignIn(subject)).toMatchObject({ result: 'not_linked' })
    expect(await auditActions(staff.cookie)).toEqual(expect.arrayContaining(['account.identity_unlinked', 'account.sign_in_methods_removed']))
  })

  it('refuse a claim with an identity linked elsewhere, keeping the link, and a link after the browser signed out', async () => {
    const subject = `alice-${newId()}`
    const staff = await owner()
    const { link: first } = await invited(staff.cookie, 'Alice')
    await providerSignIn(subject, { purpose: 'claim', token: linkToken(first.url) })
    const { account: bob, link: second } = await invited(staff.cookie, 'Bob')
    expect(await providerSignIn(subject, { purpose: 'claim', token: linkToken(second.url) })).toMatchObject({ result: 'already_linked', cookie: undefined })
    expect((await openLink(linkToken(second.url))).response.status).toBe(200)
    expect((await directoryStatus(staff.cookie, bob.id))).toBe('invited')

    const carol = await session('carol')
    const start = await call(`${api}/auth/provider/start`, { method: 'POST', cookie: carol, body: { provider: identityProvider.id, purpose: 'link', returnTo: '/' } })
    const { url } = await json(start)
    await call(`${api}/auth/logout`, { method: 'POST', cookie: carol })
    const carolSubject = `carol-${newId()}`
    const callback = identityProvider.authorize(url, carolSubject)
    const providerCookie = start.headers.getSetCookie().find(value => value.startsWith('__Host-testready_provider='))!.split(';')[0]
    const response = await call(`${callback.pathname}${callback.search}`, { cookie: `${providerCookie}; ${carol}` })
    expect(response.headers.get('Location')).toMatch(/result=failed/)
    expect((await auditActions(staff.cookie)).filter(action => action === 'account.identity_linked')).toHaveLength(1)
    expect(await count('SELECT COUNT(*) AS count FROM auth_identities WHERE subject = ?', carolSubject)).toBe(0)
  })

  it('register a new account with no permissions while the owner allows it, for a verified email in an allowed domain', async () => {
    const staff = await owner()
    const register = (subject: string, claims: IdentityClaims) => providerSignIn(subject, { claims })
    expect(await register('nova', { email: 'nova@campus.test', email_verified: true })).toMatchObject({ result: 'not_linked', cookie: undefined })
    const { revision, ...closed } = await restoredSignIn(staff.cookie)
    expect(closed).toEqual({ registration: false, allowedDomains: [], registrationGroupId: null })
    await json(await saveSignIn(staff.cookie, { registration: true, allowedDomains: ['Campus.test'], registrationGroupId: null, revision }))
    expect((await json(await call(`${api}/auth/session`))).site.signIn)
      .toEqual({ registration: true, allowedDomains: ['campus.test'], providers: [{ id: identityProvider.id, name: 'Campus' }] })

    for (const claims of [{ email: 'x@elsewhere.test', email_verified: true }, { email: 'x@campus.test', email_verified: false }, { email: 'x@campus.test' }]) {
      expect((await register('outsider', claims)).result, JSON.stringify(claims)).toBe('not_linked')
    }
    const nova = await register('nova', { email: 'Nova@Campus.test', email_verified: true, name: 'Nova Example' })
    expect(nova.result).toBe('registered')
    expect(await account(nova.cookie!)).toMatchObject({ name: 'Nova Example', email: 'Nova@Campus.test', role: 'learner', permissions: [] })
    expect((await call(`${api}/catalog/sets`, { cookie: nova.cookie })).status).toBe(403)
    expect((await providerSignIn('nova')).result).toBe('signed_in')
    // Another account's email is never taken over; the new account goes without one, named by the email it verified.
    const twin = await register('twin', { email: 'nova@campus.test', email_verified: true })
    expect(await account(twin.cookie!)).toMatchObject({ name: 'nova@campus.test', email: null })
    expect(await auditActions(staff.cookie)).toEqual(expect.arrayContaining(['site.sign_in_updated', 'account.registered']))

    // An email the token leaves unmarked is trusted only from a provider that verifies every email it releases.
    await sql('UPDATE sign_in_providers SET emails_verified = 1 WHERE id = ?', identityProvider.id)
    onTestFinished(() => sql('UPDATE sign_in_providers SET emails_verified = 0 WHERE id = ?', identityProvider.id).then(() => undefined))
    expect((await register('unmarked', { email: 'unmarked@campus.test' })).result).toBe('registered')
    expect((await register('refused', { email: 'refused@campus.test', email_verified: false })).result).toBe('not_linked')

    await json(await saveSignIn(staff.cookie, { registration: false, allowedDomains: [], registrationGroupId: null, revision: revision + 1 }))
    expect((await register('late', { email: 'late@campus.test', email_verified: true })).result).toBe('not_linked')
  })

  it('let only the owner decide who may register, with valid distinct domains at the current revision', async () => {
    const staff = await owner()
    const manager = await signedIn('manager', { role: 'manager', management: ['accounts.read', 'accounts.invite'] })
    const { revision } = await restoredSignIn(staff.cookie)
    const save = (cookie: string, body: object) => saveSignIn(cookie, { registration: true, allowedDomains: [], registrationGroupId: null, revision, ...body })
    expect((await save(manager.cookie, {})).status).toBe(403)
    expect((await manage(manager.cookie, '/site/sign-in')).status).toBe(403)
    for (const allowedDomains of [['@campus.test'], ['https://campus.test'], ['campus'], ['a.test', 'A.test'], Array.from({ length: 21 }, (_, index) => `d${index}.test`)]) {
      expect((await save(staff.cookie, { allowedDomains })).status, allowedDomains.join(',')).toBe(400)
    }
    expect((await save(staff.cookie, { registrationGroupId: 'newcomers' })).status).toBe(400)
    expect(await json(await save(staff.cookie, { registrationGroupId: newId() }), 409)).toEqual({ error: 'management_conflict' })
    await expectStatus(save(staff.cookie, {}), 200)
    expect(await json(await save(staff.cookie, {}), 409)).toEqual({ error: 'management_conflict' })
  })

  it('put every registered account in the owner\'s group for new accounts, until that group is deleted', async () => {
    const staff = await owner()
    const name = unique('Newcomers')
    const newcomers = await group(name, ['practice.view'])
    const { revision } = await restoredSignIn(staff.cookie)
    // The groups to choose from are the manager workspace's.
    expect(await signInSettings(staff.cookie)).not.toHaveProperty('groups')
    expect((await json(await manage(staff.cookie, '/workspace'))).groups).toContainEqual(expect.objectContaining({ id: newcomers, name }))
    await json(await saveSignIn(staff.cookie, { registration: true, allowedDomains: [], registrationGroupId: newcomers, revision }))
    expect(await signInSettings(staff.cookie)).toMatchObject({ registrationGroupId: newcomers, revision: revision + 1 })
    // Visitors learn only whether they can register, not which group new accounts join.
    expect((await json(await call(`${api}/auth/session`))).site.signIn).not.toHaveProperty('registrationGroupId')

    const registered = await providerSignIn(`newcomer-${newId()}`, { claims: { email: `${unique('newcomer')}@campus.test`, email_verified: true } })
    expect(registered.result).toBe('registered')
    const { id } = await account(registered.cookie!)
    expect(await count('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ? AND user_id = ?', newcomers, id)).toBe(1)
    expect((await call(`${api}/catalog/sets`, { cookie: registered.cookie })).status).toBe(200)
    expect((await auditEvents(staff.cookie)).find(event => event.action === 'site.sign_in_updated')?.detail)
      .toEqual({ registration: true, allowedDomains: [], registrationGroupId: newcomers })

    await sql('DELETE FROM learner_groups WHERE id = ?', newcomers)
    expect((await signInSettings(staff.cookie)).registrationGroupId).toBeNull()
    const later = await providerSignIn(`newcomer-${newId()}`, { claims: { email: `${unique('newcomer')}@campus.test`, email_verified: true } })
    expect(later.result).toBe('registered')
    expect(await count('SELECT COUNT(*) AS count FROM group_members WHERE user_id = ?', (await account(later.cookie!)).id)).toBe(0)
  })

  it('are managed by the owner, with secrets kept back and the redirect URI to register', async () => {
    const subject = `alice-${newId()}`
    const staff = await owner()
    const manager = await signedIn('manager', { role: 'manager', management: ['accounts.read', 'accounts.invite'] })
    const save = (cookie: string, id: string, body: object) => manage(cookie, `/site/sign-in/providers/${id}`, 'PUT',
      { name: 'Campus two', issuer: identityProvider.issuer, clientId: 'second-client', clientSecret: 'second-secret', emailsVerified: false, revision: null, ...body })
    // The test site's provider is offered to every test in the file: it is offered afresh once this test has changed it.
    onTestFinished(async () => {
      await manage(staff.cookie, `/site/sign-in/providers/${identityProvider.id}`, 'DELETE')
      await identityProvider.offer()
    })
    const settings = await signInSettings(staff.cookie)
    expect(settings).toMatchObject({ redirectUri: `${env.APP_ORIGIN}/api/v1/auth/provider/callback` })
    expect(settings.providers).toEqual([{ id: identityProvider.id, name: 'Campus', issuer: identityProvider.issuer, clientId: identityProvider.clientId, emailsVerified: false, revision: expect.any(Number) }])
    const [{ revision }] = settings.providers
    expect(JSON.stringify(settings)).not.toContain('integration-only')

    expect((await save(manager.cookie, newId(), {})).status).toBe(403)
    expect(await json(await save(staff.cookie, newId(), {}), 409)).toEqual({ error: 'sign_in_provider_taken' })
    expect(await json(await save(staff.cookie, newId(), { issuer: 'https://unknown.example.test' }), 400)).toEqual({ error: 'sign_in_provider_unreachable' })
    expect((await save(staff.cookie, newId(), { issuer: 'http://id.example.test' })).status).toBe(400)
    expect((await save(staff.cookie, newId(), { issuer: 'https://unknown.example.test', clientSecret: null })).status).toBe(400)

    // A change keeps the issuer and, without a new one, the secret: sign-in still works after renaming.
    expect(await json(await save(staff.cookie, identityProvider.id, { name: 'Campus ID', clientId: identityProvider.clientId, clientSecret: null, revision })))
      .toMatchObject({ name: 'Campus ID', revision: revision + 1 })
    expect((await save(staff.cookie, identityProvider.id, { name: 'Stale', clientId: identityProvider.clientId, clientSecret: null, revision })).status).toBe(409)
    expect((await json(await call(`${api}/auth/session`))).site.signIn.providers).toEqual([{ id: identityProvider.id, name: 'Campus ID' }])
    const { link } = await invited(staff.cookie)
    expect((await providerSignIn(subject, { purpose: 'claim', token: linkToken(link.url) })).result).toBe('joined')

    // Removing a provider pauses its sign-ins and keeps the links; offering the same issuer again restores them.
    await expectStatus(manage(staff.cookie, `/site/sign-in/providers/${identityProvider.id}`, 'DELETE'), 204)
    expect((await json(await call(`${api}/auth/session`))).site.signIn.providers).toEqual([])
    expect(await count('SELECT COUNT(*) AS count FROM auth_identities WHERE issuer = ? AND subject = ?', identityProvider.issuer, subject)).toBe(1)
    await identityProvider.offer()
    expect((await providerSignIn(subject)).result).toBe('signed_in')
    expect(await auditActions(staff.cookie)).toEqual(expect.arrayContaining(['site.sign_in_provider_saved', 'site.sign_in_provider_removed']))
  })
})
