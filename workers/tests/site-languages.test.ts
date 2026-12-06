import { seedModelProfile } from './helpers/ai'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'
import { env } from 'cloudflare:workers'
import { aiTraceRetentionLimits, aiUsageLimits, defaultSiteLanguages, supportedLocales } from '@testready/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { materialQuery } from '../src/catalog/material-text'
import { api, call, json, manage } from './helpers/api'
import { messageText, systemPrompt } from './helpers/completion'
import { command, generation, mixedQuestions, owner, publishedPractice, reachShortAnswer, signedIn, sql, startAttempt } from './helpers/fixtures'

const setLanguages = (cookie: string, body: object) => manage(cookie, '/site/languages', 'PUT', body)
const siteLanguages = async (cookie?: string) => (await json(await call(`${api}/auth/session`, { cookie }))).site.languages

beforeEach(() => seedModelProfile())

describe('site settings', () => {
  it('seeds each singleton setting in the schema with its shared default at revision 0', async () => {
    const [languages, retention, ai] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare('SELECT enabled_locales AS enabled, default_locale AS defaultLocale, content_locale AS contentLocale, revision FROM site_language_settings'),
      env.DB.prepare('SELECT retention_days AS days, revision FROM ai_trace_settings'),
      env.DB.prepare('SELECT daily_tokens AS dailyTokens, active_profile AS activeProfile FROM hosted_ai_settings'),
    ])
    expect(languages!.results.map(row => ({ ...row, enabled: JSON.parse(row.enabled as string) }))).toEqual([{ ...defaultSiteLanguages, revision: 0 }])
    expect(retention!.results).toEqual([{ days: aiTraceRetentionLimits.defaultDays, revision: 0 }])
    expect(ai!.results.map(row => row.dailyTokens)).toEqual([aiUsageLimits.defaultDailyTokens])
  })
})

describe('site languages', () => {
  it('offers every supported interface language, with English as the default and content language, until an owner saves a setting', async () => {
    expect(defaultSiteLanguages).toEqual({ enabled: supportedLocales.map(({ code }) => code), defaultLocale: 'en', contentLocale: 'en' })
    expect(await siteLanguages()).toEqual(defaultSiteLanguages)
    expect(await json(await manage((await owner()).cookie, '/site/languages'))).toEqual({ ...defaultSiteLanguages, revision: 0 })
  })

  it('lets an owner offer a single language other than English', async () => {
    const staff = await owner()
    expect(await json(await setLanguages(staff.cookie, { enabled: ['fr'], defaultLocale: 'fr', contentLocale: 'en', revision: 0 })))
      .toEqual({ enabled: ['fr'], defaultLocale: 'fr', contentLocale: 'en', revision: 1 })
  })

  it('lets an owner change the offered languages and the content language, guarded by revision and audited', async () => {
    const staff = await owner()
    const saved = await json(await setLanguages(staff.cookie, { enabled: ['zh', 'fr', 'en'], defaultLocale: 'fr', contentLocale: 'ar', revision: 0 }))
    // The enabled list is stored in catalogue order, whatever order the request used.
    expect(saved).toEqual({ enabled: ['zh', 'en', 'fr'], defaultLocale: 'fr', contentLocale: 'ar', revision: 1 })
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', contentLocale: 'en', revision: 0 })).status).toBe(409)
    expect(await json(await manage(staff.cookie, '/site/languages'))).toEqual(saved)

    const audit = await env.DB.prepare("SELECT actor_id AS actor, detail FROM manager_audit WHERE action = 'site.languages_updated'").all<{ actor: string; detail: string }>()
    expect(audit.results.map(row => ({ actor: row.actor, detail: JSON.parse(row.detail) }))).toEqual([
      { actor: staff.id, detail: { enabled: ['zh', 'en', 'fr'], defaultLocale: 'fr', contentLocale: 'ar' } },
    ])
  })

  it('delivers the saved setting to signed-out visitors and every signed-in account', async () => {
    const staff = await owner()
    await json(await setLanguages(staff.cookie, { enabled: ['en', 'ar'], defaultLocale: 'ar', contentLocale: 'fr', revision: 0 }))
    const learner = await signedIn('alice')
    const expected = { enabled: ['en', 'ar'], defaultLocale: 'ar', contentLocale: 'fr' }
    expect(await siteLanguages()).toEqual(expected)
    expect(await siteLanguages(learner.cookie)).toEqual(expected)
    expect(await siteLanguages(staff.cookie)).toEqual(expected)
  })

  it('keeps the setting owner-only, including for managers with every site-wide grant', async () => {
    const manager = await signedIn('manager', {
      role: 'manager', management: ['accounts.read', 'audit.view', 'ai.config.read', 'ai.config.write', 'content.read', 'content.write'],
    })
    const learner = await signedIn('alice', { permissions: ['practice.view', 'search.view'] })
    const change = { enabled: ['en'], defaultLocale: 'en', contentLocale: 'fr', revision: 0 }
    for (const cookie of [manager.cookie, learner.cookie]) {
      expect((await manage(cookie, '/site/languages')).status).toBe(403)
      expect((await setLanguages(cookie, change)).status).toBe(403)
    }
    expect((await call(`${api}/manager/site/languages`, { method: 'PUT', body: change })).status).toBe(401)
    expect(await siteLanguages()).toEqual(defaultSiteLanguages)
  })

  it.each([
    ['no offered language', { enabled: [], defaultLocale: 'en', contentLocale: 'en' }],
    ['a default that is not offered', { enabled: ['en', 'fr'], defaultLocale: 'zh', contentLocale: 'en' }],
    ['an unsupported locale', { enabled: ['en', 'pt'], defaultLocale: 'en', contentLocale: 'en' }],
    ['a repeated locale', { enabled: ['en', 'fr', 'fr'], defaultLocale: 'en', contentLocale: 'en' }],
    ['a locale list that is not an array', { enabled: 'en', defaultLocale: 'en', contentLocale: 'en' }],
    ['an unsupported content language', { enabled: ['en'], defaultLocale: 'en', contentLocale: 'pt' }],
    ['no content language', { enabled: ['en'], defaultLocale: 'en' }],
    ['an unknown field', { enabled: ['en'], defaultLocale: 'en', contentLocale: 'en', extra: true }],
  ])('rejects %s', async (_case, body) => {
    const staff = await owner()
    expect((await setLanguages(staff.cookie, { ...body, revision: 0 })).status).toBe(400)
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', contentLocale: 'en', revision: -1 })).status).toBe(400)
    expect((await json(await manage(staff.cookie, '/site/languages'))).revision).toBe(0)
  })

  it('refuses a save from an owner whose session ends or who loses the owner role first', async () => {
    const staff = await owner()
    await sql("UPDATE users SET role = 'manager' WHERE id = ?", staff.id)
    expect((await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', contentLocale: 'en', revision: 0 })).status).toBe(403)
    const other = await owner('other-owner')
    await sql('UPDATE users SET disabled_at = ? WHERE id = ?', Date.now(), other.id)
    expect((await setLanguages(other.cookie, { enabled: ['en'], defaultLocale: 'en', contentLocale: 'en', revision: 0 })).status).toBe(401)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'site.languages_updated'").first('count')).toBe(0)
  })
})

describe('content language', () => {
  const gradingLanguage = () => {
    const grading = modelProvider.calls.findLast(entry => systemPrompt(entry.body!).startsWith('You are a strict but fair exam grader.'))!
    return JSON.parse(messageText(grading.body!.messages[1])).language
  }
  const generate = async (cookie: string) =>
    (await json(await call(`${api}/tools/generate`, { cookie, method: 'POST', body: generation }))).questions[0].analysis

  it('sets the language questions are generated and short answers are graded in', async () => {
    const staff = await owner()
    const questions = await mixedQuestions(staff.cookie)
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'generate.run'] })
    expect(await generate(learner.cookie)).toBe('English')
    const first = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    await command(learner.cookie, first.path, await reachShortAnswer(learner.cookie, first.path, questions),
      { type: 'answer', questionId: questions[4]!.id, option: acceptedShortAnswer })
    expect(gradingLanguage()).toBe('English')

    // The learner's interface language does not matter: the request carries none, and the site's content language applies.
    await json(await setLanguages(staff.cookie, { enabled: ['en'], defaultLocale: 'en', contentLocale: 'fr', revision: 0 }))
    expect(await generate(learner.cookie)).toBe('French')
    const second = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    await command(learner.cookie, second.path, await reachShortAnswer(learner.cookie, second.path, questions),
      { type: 'answer', questionId: questions[4]!.id, option: acceptedShortAnswer })
    expect(gradingLanguage()).toBe('French')
  })

  it('leaves out the common words of the content language from material searches', () => {
    expect(materialQuery('the circuit and the load', 'en')).toBe('"circuit" OR "load"')
    expect(materialQuery('le circuit et la charge', 'fr')).toBe('"circuit" OR "charge"')
    expect(materialQuery('le circuit', 'en')).toBe('"le" OR "circuit"')
  })
})
