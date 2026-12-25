import { newId, type LearnerQuotas, type OrganizationSettings } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { api, call, expectStatus, json } from './helpers/api'
import { count } from './helpers/fixtures'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'

const read = async (org: TestOrganization, who = org.owner): Promise<OrganizationSettings> => json(await org.call(who, '/settings'))
const put = (org: TestOrganization, who: TestMember, section: string, value: object, expected: object) => org.call(who, `/settings/${section}`, 'PUT', { value, expected })
/** Saves a section over what it is now. */
const save = async (org: TestOrganization, who: TestMember, section: keyof OrganizationSettings, value: object) => put(org, who, section, value, (await read(org))[section])

describe('organization settings', () => {
  it('start from the defaults, and are saved a section at a time over what staff read', async () => {
    const [org, other] = [await organization(), await organization()]
    const before = await read(org)
    expect(before).toMatchObject({ languages: { default: 'en', content: 'en' }, registration: { open: false, domains: [], groupId: null }, retention: { days: 30 } })
    const languages = { enabled: ['en', 'zh'], default: 'zh', content: 'en' }
    // Offered in the product's order, however they were chosen.
    const saved: OrganizationSettings = await json(await save(org, org.owner, 'languages', { ...languages, enabled: ['zh', 'en'] }))
    expect(saved).toMatchObject({ languages: { default: 'zh', content: 'en' }, limits: before.limits })
    expect([...saved.languages.enabled].sort()).toEqual(['en', 'zh'])
    expect(await json(await put(org, org.owner, 'languages', languages, before.languages), 409)).toEqual({ error: 'management_conflict', current: saved.languages })
    // Someone who read the page before that change still saves another section.
    await expectStatus(put(org, org.owner, 'retention', { days: 7 }, before.retention), 200)
    expect((await json(await call(`${api}/auth/organizations/${org.slug}`))).languages).toEqual(saved.languages)
    expect(await read(other)).toEqual(before)
    expect((await org.audited()).slice(-2).map(entry => [entry.action, JSON.parse(entry.detail!)])).toEqual([['settings.languages_changed', saved.languages], ['settings.retention_changed', { days: 7 }]])
  })

  it('are each for staff with that section\'s permission', async () => {
    const org = await organization()
    const administrator = await org.member('administrator', 'administrator')
    const { limits } = await read(org, administrator)
    await expectStatus(save(org, administrator, 'limits', { ...limits, quotas: { ...limits.quotas, boards: 3 } }), 200)
    // How long records are kept is the owner's.
    expect((await save(org, administrator, 'retention', { days: 1 })).status).toBe(403)
    const people = await org.member('people', 'people-manager')
    expect((await org.call(people, '/settings')).status).toBe(403)
    expect((await save(org, people, 'languages', { enabled: ['en'], default: 'en', content: 'en' })).status).toBe(403)
  })

  it('refuse what makes no sense', async () => {
    const org = await organization()
    const { limits } = await read(org)
    for (const [section, body] of [
      ['languages', { enabled: ['en'], default: 'zh', content: 'en' }], ['languages', { enabled: [], default: 'en', content: 'en' }], ['languages', { enabled: ['xx'], default: 'xx', content: 'en' }],
      ...[['@campus.test'], ['https://campus.test'], ['campus'], ['a.test', 'A.test']].map(domains => ['registration', { open: true, domains, groupId: null }]),
      ['limits', { ...limits, quotas: { ...limits.quotas, boards: -1 } }], ['limits', { ...limits, limits: { ...limits.limits, uploadBytes: 1 } }], ['retention', { days: 0 }],
    ] as [keyof OrganizationSettings, object][]) expect((await save(org, org.owner, section, body)).status, JSON.stringify(body)).toBe(400)
  })

  it('let registering people join a group of the organization that holds learner roles only', async () => {
    const [org, other] = [await organization(), await organization()]
    const [newcomers, leads, foreign] = [await org.group('Newcomers'), await org.group('Leads'), await other.group('Theirs')]
    await org.give(newcomers, 'learner')
    await org.give(leads, 'auditor')
    const choose = (groupId: string) => save(org, org.owner, 'registration', { open: true, domains: ['Campus.test'], groupId })
    for (const refused of [leads, foreign, newId()]) expect(await json(await choose(refused), 409)).toEqual({ error: 'source_unavailable' })
    expect((await json(await choose(newcomers))).registration).toEqual({ open: true, domains: ['campus.test'], groupId: newcomers })
    await expectStatus(org.call(org.owner, `/groups/${newcomers}`, 'DELETE'), 204)
    expect((await read(org)).registration.groupId).toBeNull()
  })
})

describe('quotas of members and groups', () => {
  const quotas: LearnerQuotas = { fileBytes: 1_000_000, textBytes: 100_000, learnings: 1, boards: 2, answerChars: 500 }

  it('are set and taken away by who may, when they still are what staff read', async () => {
    const org = await organization()
    const learner = await org.member('learner', 'learner')
    const group = await org.group('Readers')
    const set = (who: TestMember, of: string, id: string, body: object) => org.call(who, `/quotas/${of}/${id}`, 'PUT', body)
    await expectStatus(set(org.owner, 'members', learner.id, { quotas, expected: null }), 204)
    expect(await json(await set(org.owner, 'members', learner.id, { quotas, expected: null }), 409)).toEqual({ error: 'management_conflict', current: quotas })
    expect((await json(await org.call(org.owner, `/members/${learner.id}`))).storage).toEqual({ own: quotas, quotas, source: 'member', used: { fileBytes: 0, textBytes: 0, learnings: 0, boards: 0 } })
    await expectStatus(set(org.owner, 'members', learner.id, { quotas: { ...quotas, boards: 5 }, expected: quotas }), 204)
    expect(await count('SELECT boards AS count FROM member_quotas WHERE member_id = ?', learner.id)).toBe(5)
    await expectStatus(set(org.owner, 'members', learner.id, { quotas: null, expected: { ...quotas, boards: 5 } }), 204)
    expect(await count('SELECT COUNT(*) AS count FROM member_quotas WHERE member_id = ?', learner.id)).toBe(0)
    await expectStatus(set(org.owner, 'groups', group, { quotas: { ...quotas, priority: 2 }, expected: null }), 204)
    expect((await json(await org.call(org.owner, `/groups/${group}`))).quotas).toEqual({ ...quotas, priority: 2 })
    await expectStatus(org.call(org.owner, `/groups/${group}/members`, 'POST', { member: learner.id }), 204)
    expect((await json(await org.call(org.owner, `/members/${learner.id}`))).storage).toMatchObject({ own: null, quotas, source: 'group' })
    expect((await set(org.owner, 'groups', learner.id, { quotas: { ...quotas, priority: 2 }, expected: null })).status).toBe(404)
    expect((await set(learner, 'members', learner.id, { quotas: null, expected: null })).status).toBe(403)
    const elsewhere = await organization()
    expect((await elsewhere.call(elsewhere.owner, `/quotas/members/${learner.id}`, 'PUT', { quotas, expected: null })).status).toBe(404)
  })
})
