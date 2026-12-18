import { seedModelProfile } from './helpers/ai'
import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import {
  learnerQuotaDefaults, mebibyte, newId, siteLimitDefaults, type AccountQuotas, type GroupQuotas, type LearnerQuotas, type SiteLimits,
} from '@testready/shared'
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { api, call, expectStatus, json, manage, upload } from './helpers/api'
import {
  auditEvents, command, group, mixedQuestions, owner, ownQuotas, publishedPractice, reachShortAnswer, signedIn, sql, startAttempt, written,
} from './helpers/fixtures'
import { learningFixture } from './helpers/learning'
import { sampleLesson, lessonSave } from './helpers/lessons'
import { acceptedShortAnswer } from './helpers/model-provider'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))
const session = async (cookie?: string) => json(await call(`${api}/auth/session`, { cookie }))
const quotasOf = async (cookie: string): Promise<LearnerQuotas> => (await session(cookie)).account.quotas
const siteLimits = async (cookie: string): Promise<SiteLimits> => json(await manage(cookie, '/site/limits'))
const saveSiteLimits = (cookie: string, body: object) => manage(cookie, '/site/limits', 'PUT', body)
const saveAccountQuotas = (cookie: string, id: string, quotas: LearnerQuotas | null, expected: LearnerQuotas | null) =>
  manage(cookie, `/quotas/accounts/${id}`, 'PUT', { quotas, expected })
const saveGroupQuotas = (cookie: string, id: string, quotas: GroupQuotas | null, expected: GroupQuotas | null) =>
  manage(cookie, `/quotas/groups/${id}`, 'PUT', { quotas, expected })

/** The site's limits as the owner of `cookie` reads them, put back when the test finishes: every test in the file shares them. */
async function restoredLimits(cookie: string) {
  const current = await siteLimits(cookie)
  onTestFinished(async () => {
    const { revision } = await siteLimits(cookie)
    expect((await saveSiteLimits(cookie, { ...current, revision })).status).toBe(200)
  })
  return current
}

/** Group quotas of `priority` with `fileBytes`, the rest the site's defaults. */
const groupQuotas = (priority: number, fileBytes: number): GroupQuotas => ({ ...learnerQuotaDefaults, fileBytes, priority })

beforeAll(() => seedModelProfile())

describe('site limits', () => {
  it('seed the site\'s limits and default quotas in the schema with their shared defaults at revision 0', async () => {
    // The file's tests change the shared row, so the schema is read as a new deployment starts from it, in a database of its own.
    const db = env.FRESH_DB
    await applyD1Migrations(db, env.SCHEMA_MIGRATIONS)
    const row = await db.prepare(`SELECT upload_bytes AS uploadBytes, tutor_board_tokens AS tutorBoardTokens, tutor_object_chars AS tutorObjectChars,
      file_bytes AS fileBytes, text_bytes AS textBytes, learnings, boards, answer_chars AS answerChars, revision FROM site_limits`).all()
    expect(row.results).toEqual([{ ...siteLimitDefaults, ...learnerQuotaDefaults, revision: 0 }])
  })

  it('let the owner alone change them, guarded by revision and audited, and deliver the upload limit with the session', async () => {
    const staff = await owner()
    const manager = await signedIn('limits-manager', { role: 'manager', management: ['accounts.read', 'ai.config.write'] })
    const current = await restoredLimits(staff.cookie)
    const changed = { limits: { ...current.limits, uploadBytes: 50 * mebibyte, tutorBoardTokens: 4000 }, quotas: { ...current.quotas, boards: 5 } }
    expect((await saveSiteLimits(manager.cookie, { ...changed, revision: current.revision })).status).toBe(403)
    expect((await call(`${api}/manager/site/limits`, { cookie: manager.cookie })).status).toBe(403)
    // A value out of its range is refused before anything is saved.
    expect((await saveSiteLimits(staff.cookie, { ...changed, limits: { ...changed.limits, uploadBytes: 1 }, revision: current.revision })).status).toBe(400)
    const saved = await json(await saveSiteLimits(staff.cookie, { ...changed, revision: current.revision }))
    expect(saved).toEqual({ ...changed, revision: current.revision + 1 })
    // A save over a revision read before is a conflict and changes nothing.
    expect(await json(await saveSiteLimits(staff.cookie, { ...current }), 409)).toEqual({ error: 'management_conflict' })
    expect(await siteLimits(staff.cookie)).toEqual(saved)
    // Every visitor gets the upload limit; a signed-in account its quotas, here the site default.
    expect((await session()).site.limits).toEqual({ uploadBytes: changed.limits.uploadBytes })
    const learner = await signedIn('limits-learner')
    expect(await quotasOf(learner.cookie)).toEqual(changed.quotas)
    const audit = (await auditEvents(staff.cookie)).filter(event => event.action === 'site.limits_updated')
    expect(audit.map(event => ({ actor: event.actorId, detail: event.detail }))).toEqual([{ actor: staff.id, detail: changed }])
  })
})

describe('quotas', () => {
  it('resolve an account\'s own, else its groups\' by priority with ties to the lowest group id, else the site default', async () => {
    const staff = await owner()
    const learner = await signedIn('quota-learner')
    const { quotas: site } = await siteLimits(staff.cookie)
    expect(await quotasOf(learner.cookie)).toEqual(site)
    // Groups made in this order have ascending ids (UUIDv7), so a tie goes to the first.
    const [first, second, third] = [await group(`quota-a-${newId()}`), await group(`quota-b-${newId()}`), await group(`quota-c-${newId()}`)]
    for (const id of [first, second, third]) await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', id, learner.id)
    expect(await json(await saveGroupQuotas(staff.cookie, third, groupQuotas(5, 3000), null))).toEqual({ quotas: groupQuotas(5, 3000) })
    expect((await quotasOf(learner.cookie)).fileBytes).toBe(3000)
    // The lowest priority among the account's groups applies, the lowest group id among equals.
    await expectStatus(saveGroupQuotas(staff.cookie, second, groupQuotas(1, 2000), null), 200)
    expect((await quotasOf(learner.cookie)).fileBytes).toBe(2000)
    await expectStatus(saveGroupQuotas(staff.cookie, first, groupQuotas(1, 1000), null), 200)
    expect((await quotasOf(learner.cookie)).fileBytes).toBe(1000)
    // An account's own quotas come before any group's, whole: every quota of the record applies.
    const own = { ...learnerQuotaDefaults, fileBytes: 9000, textBytes: 700, boards: 2 }
    const view: AccountQuotas = await json(await saveAccountQuotas(staff.cookie, learner.id, own, null))
    expect(view).toEqual({ personal: own, effective: own, source: 'account', fileUsed: 0, textUsed: 0 })
    expect(await quotasOf(learner.cookie)).toEqual(own)
    // Removing them falls back to the groups; removing the group's to the next group, then to the site.
    expect(await json(await saveAccountQuotas(staff.cookie, learner.id, null, own)))
      .toEqual({ personal: null, effective: { ...learnerQuotaDefaults, fileBytes: 1000 }, source: 'group', fileUsed: 0, textUsed: 0 })
    await expectStatus(saveGroupQuotas(staff.cookie, first, null, groupQuotas(1, 1000)), 200)
    expect((await quotasOf(learner.cookie)).fileBytes).toBe(2000)
    await sql('DELETE FROM group_members WHERE user_id = ?', learner.id)
    expect(await quotasOf(learner.cookie)).toEqual(site)
    // The owner sees each account's quotas, where they come from and the files and text it keeps; the workspace each group's.
    const { accounts } = await json(await manage(staff.cookie, `/accounts?q=${learner.id}`))
    expect(accounts[0].quotas).toEqual({ personal: null, effective: site, source: 'site', fileUsed: 0, textUsed: 0 })
    const { groups } = await json(await manage(staff.cookie, '/workspace'))
    expect(groups.find((entry: { id: string }) => entry.id === second).quotas).toEqual(groupQuotas(1, 2000))
    expect(groups.find((entry: { id: string }) => entry.id === first).quotas).toBeNull()
  })

  it('save as the owner alone, guarded by the values read, and audited', async () => {
    const staff = await owner()
    const manager = await signedIn('quota-manager', { role: 'manager', management: ['accounts.read', 'groups.read', 'groups.write', 'ai.config.write'] })
    const learner = await signedIn('quota-saved')
    const groupId = await group(`quota-saved-${newId()}`)
    const own = { ...learnerQuotaDefaults, learnings: 3 }
    expect((await saveAccountQuotas(manager.cookie, learner.id, own, null)).status).toBe(403)
    expect((await saveGroupQuotas(manager.cookie, groupId, groupQuotas(1, 10), null)).status).toBe(403)
    // A manager sees neither an account's nor a group's quotas.
    expect((await json(await manage(manager.cookie, `/accounts?q=${learner.id}`))).accounts[0].quotas).toBeNull()

    await expectStatus(saveAccountQuotas(staff.cookie, learner.id, own, null), 200)
    // A save over values read before is a conflict; so is one for quotas the account no longer has.
    expect(await json(await saveAccountQuotas(staff.cookie, learner.id, { ...own, learnings: 4 }, null), 409)).toEqual({ error: 'management_conflict' })
    expect(await json(await saveAccountQuotas(staff.cookie, learner.id, null, { ...own, learnings: 9 }), 409)).toEqual({ error: 'management_conflict' })
    expect((await saveAccountQuotas(staff.cookie, newId(), own, null)).status).toBe(404)
    expect((await saveAccountQuotas(staff.cookie, learner.id, { ...own, boards: -1 }, own)).status).toBe(400)
    await expectStatus(saveAccountQuotas(staff.cookie, learner.id, null, own), 200)
    await expectStatus(saveGroupQuotas(staff.cookie, groupId, groupQuotas(2, 10), null), 200)
    expect(await json(await saveGroupQuotas(staff.cookie, groupId, groupQuotas(3, 10), groupQuotas(9, 10)), 409)).toEqual({ error: 'management_conflict' })
    expect((await saveGroupQuotas(staff.cookie, newId(), groupQuotas(1, 10), null)).status).toBe(404)
    expect(await json(await saveGroupQuotas(staff.cookie, groupId, null, groupQuotas(2, 10)))).toEqual({ quotas: null })

    const audit = (await auditEvents(staff.cookie)).filter(event => event.action.endsWith('_quotas_updated'))
    expect(audit.map(event => ({ action: event.action, target: event.targetId, detail: event.detail }))).toEqual([
      { action: 'site.group_quotas_updated', target: groupId, detail: { quotas: null } },
      { action: 'site.group_quotas_updated', target: groupId, detail: { quotas: groupQuotas(2, 10) } },
      { action: 'site.account_quotas_updated', target: learner.id, detail: { quotas: null } },
      { action: 'site.account_quotas_updated', target: learner.id, detail: { quotas: own } },
    ])
  })

  it('count the images of an own learning\'s lectures toward its owner\'s files, and none of a staff learning\'s', async () => {
    const fixture = await learningFixture()
    const { practice, readers, staff, lectureId: staffLecture } = fixture
    const creator = await signedIn('quota-creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const mine = (path: string, method?: string, body?: unknown) => call(`${api}/learning/authoring${path}`, { cookie: creator.cookie, method, body })
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, title: 'Ratios', objectives: '', references: [], practice: null, revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    const image = (cookie: string, id: string, at = lecture) => upload(`${api}/learning/authoring/lectures/${at}/media/${id}`, cookie, 'image/png', png, 'PUT')
    const quota = png.byteLength * 2
    await ownQuotas(creator.id, { fileBytes: quota })
    const kept = newId()
    await expectStatus(image(creator.cookie, kept), 204)
    await expectStatus(image(creator.cookie, newId()), 204)
    expect(await json(await image(creator.cookie, newId()), 409)).toEqual({ error: 'file_storage_limit', limit: quota, used: quota })
    // An own learning's files are its learner's private data, which the browser keeps nothing of.
    const served = (cookie: string, id: string, at = lecture) => call(`${api}/learning/authoring/lectures/${at}/media/${id}`, { cookie })
    expect((await served(creator.cookie, kept)).headers.get('Cache-Control')).toBe('private, no-store')
    // Staff images of a collection's learning count toward nobody's quota, and are content for its audience.
    await ownQuotas(staff.id, { fileBytes: 0 })
    const shared = newId()
    await expectStatus(image(staff.cookie, shared, staffLecture), 204)
    expect((await served(staff.cookie, shared, staffLecture)).headers.get('Cache-Control')).toMatch(/^private, max-age=\d+, immutable$/)
  })

  it('count the lesson pages of an own learning\'s lectures toward its owner\'s text, and none of a staff learning\'s', async () => {
    const { practice, readers, staff, lectureId: staffLecture, revision: staffRevision } = await learningFixture()
    const creator = await signedIn('quota-author', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const mine = (path: string, method?: string, body?: unknown) => call(`${api}/learning/authoring${path}`, { cookie: creator.cookie, method, body })
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, title: 'Ratios', objectives: '', references: [], practice: null, revision: null }), 200)
    const lesson = sampleLesson()
    const save = (revision: number, saved = lesson) => mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, saved))
    await ownQuotas(creator.id, { textBytes: 0 })
    expect(await json(await save(0), 409)).toEqual({ error: 'text_storage_limit', limit: 0, used: 0 })
    await ownQuotas(creator.id, {})
    const { revision } = await json(await save(0))
    // The draft's pages count once, as stored, whatever the learning publishes; the owner sees them as the account's text.
    const pageBytes = (await env.DB.prepare("SELECT SUM(bytes) AS bytes FROM lecture_pages WHERE lecture_id = ? AND copy = 'draft'").bind(lecture).first<number>('bytes'))!
    expect(pageBytes).toBeGreaterThan(0)
    const { accounts } = await json(await manage((await owner()).cookie, `/accounts?q=${creator.id}`))
    expect(accounts[0].quotas.textUsed).toBe(pageBytes)
    // At a full quota, a save that adds nothing is saved and one that grows the page is refused.
    await ownQuotas(creator.id, { textBytes: pageBytes })
    const { revision: again } = await json(await save(revision))
    const longer = sampleLesson({ id: 'more', region: 'notes', kind: 'text', text: 'One more paragraph.', color: 'ink' })
    expect(await json(await save(again, longer), 409)).toEqual({ error: 'text_storage_limit', limit: pageBytes, used: pageBytes })
    // Staff lessons count toward nobody's quota.
    await ownQuotas(staff.id, { textBytes: 0 })
    await expectStatus(call(`${api}/learning/authoring/lectures/${staffLecture}/lesson`, { cookie: staff.cookie, method: 'PUT', body: lessonSave(staffRevision, lesson) }), 200)
  })

  it('refuse a written answer longer than the account\'s quota before its model grades it', async () => {
    const staff = await owner()
    const questions = mixedQuestions()
    const practice = await publishedPractice(staff.cookie, questions)
    const learner = await signedIn('quota-writer', { permissions: ['practice.view', 'practice.submit'] })
    await ownQuotas(learner.id, { answerChars: acceptedShortAnswer.length - 1 })
    expect((await quotasOf(learner.cookie)).answerChars).toBe(acceptedShortAnswer.length - 1)
    const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, questions)
    const answer = { type: 'answer', questionId: questions[4]!.id, response: written(acceptedShortAnswer) }
    expect(await json(await command(learner.cookie, path, revision, answer), 400)).toEqual({ error: 'answer_too_long', attempt: undefined })
    await ownQuotas(learner.id, { answerChars: acceptedShortAnswer.length })
    expect((await json(await command(learner.cookie, path, revision, answer))).attempt.revision).toBe(revision + 1)
  })
})
