import { env } from 'cloudflare:workers'
import { supportedLocales } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { api, call, json, manage } from './helpers/api'
import { owner, signedIn, sql } from './helpers/fixtures'

const everyLocale = supportedLocales.map(locale => locale.code)
const setLanguages = (cookie: string, body: object) => manage(cookie, '/site/languages', 'PUT', body)
const siteLanguages = async (cookie?: string) => (await json(await call(`${api}/auth/session`, { cookie }))).site.languages

describe('site languages', () => {
  it('offers every supported locale with English as the default until an owner saves a setting', async () => {
    expect(await siteLanguages()).toEqual({ enabled: everyLocale, defaultLocale: 'en' })
    expect(await json(await manage((await owner()).cookie, '/site/languages'))).toEqual({ enabled: everyLocale, defaultLocale: 'en', revision: 0 })
  })

  it('lets an owner change the offered languages, guarded by revision and audited', async () => {
    const staff = await owner()
    const saved = await json(await setLanguages(staff.cookie, { enabled: ['zh', 'fr', 'en'], defaultLocale: 'fr', revision: 0 }))
    // The enabled list is stored in catalogue order, whatever order the request used.
    expect(saved).toEqual({ enabled: ['zh', 'en', 'fr'], defaultLocale: 'fr', revision: 1 })
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', revision: 0 })).status).toBe(409)
    expect(await json(await manage(staff.cookie, '/site/languages'))).toEqual(saved)

    const audit = await env.DB.prepare("SELECT actor_id AS actor, detail FROM manager_audit WHERE action = 'site.languages_updated'").all<{ actor: string; detail: string }>()
    expect(audit.results.map(row => ({ actor: row.actor, detail: JSON.parse(row.detail) }))).toEqual([
      { actor: staff.id, detail: { enabled: ['zh', 'en', 'fr'], defaultLocale: 'fr' } },
    ])
  })

  it('delivers the saved setting to signed-out visitors and every signed-in account', async () => {
    const staff = await owner()
    await json(await setLanguages(staff.cookie, { enabled: ['en', 'ar'], defaultLocale: 'ar', revision: 0 }))
    const learner = await signedIn('alice')
    const expected = { enabled: ['en', 'ar'], defaultLocale: 'ar' }
    expect(await siteLanguages()).toEqual(expected)
    expect(await siteLanguages(learner.cookie)).toEqual(expected)
    expect(await siteLanguages(staff.cookie)).toEqual(expected)
  })

  it('keeps the setting owner-only, including for managers with every site-wide grant', async () => {
    const manager = await signedIn('manager', {
      role: 'manager', management: ['accounts.read', 'audit.view', 'ai.config.read', 'ai.config.write', 'content.read', 'content.write'],
    })
    const learner = await signedIn('alice', { permissions: ['practice.view', 'search.view'] })
    const change = { enabled: ['en'], defaultLocale: 'en', revision: 0 }
    for (const cookie of [manager.cookie, learner.cookie]) {
      expect((await manage(cookie, '/site/languages')).status).toBe(403)
      expect((await setLanguages(cookie, change)).status).toBe(403)
    }
    expect((await call(`${api}/manager/site/languages`, { method: 'PUT', body: change })).status).toBe(401)
    expect(await siteLanguages()).toEqual({ enabled: everyLocale, defaultLocale: 'en' })
  })

  it.each([
    ['English disabled', { enabled: ['fr', 'zh'], defaultLocale: 'fr' }],
    ['a default that is not offered', { enabled: ['en', 'fr'], defaultLocale: 'zh' }],
    ['an unsupported locale', { enabled: ['en', 'pt'], defaultLocale: 'en' }],
    ['a repeated locale', { enabled: ['en', 'fr', 'fr'], defaultLocale: 'en' }],
    ['a locale list that is not an array', { enabled: 'en', defaultLocale: 'en' }],
    ['an unknown field', { enabled: ['en'], defaultLocale: 'en', extra: true }],
  ])('rejects %s', async (_case, body) => {
    const staff = await owner()
    expect((await setLanguages(staff.cookie, { ...body, revision: 0 })).status).toBe(400)
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', revision: -1 })).status).toBe(400)
    expect((await json(await manage(staff.cookie, '/site/languages'))).revision).toBe(0)
  })

  it('refuses a save from an owner whose session ends or who loses the owner role first', async () => {
    const staff = await owner()
    await sql("UPDATE users SET role = 'manager' WHERE id = ?", staff.id)
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', revision: 0 })).status).toBe(403)
    const other = await owner('other-owner')
    await sql('UPDATE users SET disabled_at = ? WHERE id = ?', Date.now(), other.id)
    expect((await setLanguages(other.cookie, { enabled: ['en'], defaultLocale: 'en', revision: 0 })).status).toBe(401)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'site.languages_updated'").first('count')).toBe(0)
  })
})
