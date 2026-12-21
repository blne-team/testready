import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import {
  itemLimits, newId, optionLetters, pageLimits, practiceSetLimits, practiceSetRequests, type PracticeSetRequest, type PracticeSetSummary, type Question,
} from '@testready/shared'
import { api, call, expectStatus, json, jsonBytes, manage } from './helpers/api'
import { attemptStart, owner, practiceSetSave, practising, question, signedIn } from './helpers/fixtures'

/**
 * Saves `changes` in the requests the editor and importer send (`practiceSetRequests`), each at the revision the one
 * before answered; the draft as the last request saved it.
 */
async function saveInBatches(cookie: string, setId: string, revision: number | null,
  { collectionId, title, examOnly = false, ...changes }: Omit<PracticeSetRequest, 'examOnly'> & { examOnly?: boolean }) {
  const requests = practiceSetRequests({ collectionId, title, examOnly }, changes)
  let saved: PracticeSetSummary | undefined
  for (const request of requests) {
    const body = { ...request, revision: saved?.revision ?? revision }
    expect(jsonBytes(body)).toBeLessThanOrEqual(practiceSetLimits.batchBytes)
    saved = (await json(await manage(cookie, `/practice-sets/${setId}`, 'PUT', body))).practiceSet
  }
  return { saved: saved!, requests: requests.length }
}

/** Every question of a draft, read a page at a time. */
async function draftQuestions(cookie: string, setId: string) {
  const questions: Question[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const page: { questions: Question[]; nextCursor: string | null } =
      await json(await manage(cookie, `/practice-sets/${setId}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`))
    expect(page.questions.length).toBeLessThanOrEqual(pageLimits.practiceSetQuestions)
    expect(jsonBytes(page.questions.slice(0, -1))).toBeLessThan(pageLimits.practiceSetBytes)
    questions.push(...page.questions)
    cursor = page.nextCursor
    pages++
  } while (cursor)
  return { questions, pages }
}

async function collectionOf(cookie: string) {
  const collection = newId()
  await expectStatus(manage(cookie, `/collections/${collection}`, 'PUT', { title: 'Large banks', audience: 'signed_in', groupIds: [], revision: null }), 200)
  return collection
}

const positioned = (questions: Question[], from = 0) => questions.map((entry, index) => ({ ...entry, position: from + index }))

describe('practice set drafts', () => {
  it('saves a 2,000-question set in batches, reads it back a page at a time and publishes all of it', async () => {
    const staff = await owner('large-bank-owner')
    const collection = await collectionOf(staff.cookie)
    const setId = newId()
    const questions = Array.from({ length: 2000 }, (_, index) => question(`Question ${index + 1}: ${'Which reading is right? '.repeat(8)}`))
    const { saved, requests } = await saveInBatches(staff.cookie, setId, null,
      { collectionId: collection, title: 'Two thousand', questions: positioned(questions), moved: [], removed: [] })
    expect(requests).toBeGreaterThan(1)
    expect(saved).toMatchObject({ id: setId, revision: requests - 1, questionCount: 2000, publishedRevision: null })

    const read = await draftQuestions(staff.cookie, setId)
    expect(read.pages).toBe(2000 / pageLimits.practiceSetQuestions)
    expect(read.questions.map(entry => entry.id)).toEqual(questions.map(entry => entry.id))

    expect((await json(await manage(staff.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: saved.revision }))).practiceSet)
      .toMatchObject({ publishedRevision: saved.revision, questionCount: 2000 })
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const released = await env.DB.prepare(`SELECT COUNT(*) AS count, MIN(q.position) AS first, MAX(q.position) AS last FROM catalog_questions q
      JOIN catalog_releases r ON r.id = q.release_id WHERE r.slug = ?`).bind(setId).first()
    expect(released).toEqual({ count: 2000, first: 0, last: 1999 })
    // Search finds a released question by its set's title and its own words.
    const terms = await env.DB.prepare(`SELECT q.terms FROM catalog_questions q JOIN catalog_releases r ON r.id = q.release_id
      WHERE r.slug = ? AND q.position = 1999`).bind(setId).first<string>('terms')
    expect(terms).toMatch(/^two thousand question 2000 which reading/)

    const learner = await signedIn('large-bank-learner', { permissions: practising })
    const { attempt } = await json(await attemptStart(learner.cookie, { slug: setId, version: 1 }).response)
    expect(attempt.questionCount).toBe(2000)
  })

  it('moves and removes questions, and adds them between others, request by request', async () => {
    const staff = await owner('reorder-owner')
    const collection = await collectionOf(staff.cookie)
    const setId = newId()
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(prompt => question(prompt)) as [Question, Question, Question, Question]
    const { practiceSet: created } = await json(await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT',
      practiceSetSave({ collectionId: collection, title: 'Order', questions: [a, b, c], revision: null })))
    // B leaves, C moves first, D is added between C and A, and A's prompt changes.
    const changed = { ...a, item: { ...a.item, prompt: 'A, revised' } }
    const { practiceSet: updated } = await json(await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', {
      collectionId: collection, title: 'Order', examOnly: false, revision: created.revision,
      questions: [{ ...d, position: 1 }, { ...changed, position: 2 }], moved: [{ id: c.id, position: 0 }], removed: [b.id],
    }))
    expect(updated).toMatchObject({ revision: 1, questionCount: 3 })
    expect((await draftQuestions(staff.cookie, setId)).questions).toEqual([c, d, changed])
    // A request at a revision that moved on changes nothing.
    expect(await json(await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', {
      collectionId: collection, title: 'Order', examOnly: false, revision: created.revision, questions: [], moved: [], removed: [c.id],
    }), 409)).toEqual({ error: 'management_conflict' })
    expect((await draftQuestions(staff.cookie, setId)).questions).toHaveLength(3)
    // Each change names its own question.
    expect((await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', {
      collectionId: collection, title: 'Order', revision: 1, questions: [], moved: [{ id: c.id, position: 3 }], removed: [c.id],
    })).status).toBe(400)
  })

  it('refuses to publish a draft without questions', async () => {
    const staff = await owner('empty-bank-owner')
    const collection = await collectionOf(staff.cookie)
    const setId = newId()
    const only = question('Only')
    await expectStatus(manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Empty', questions: [only], revision: null })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${setId}`, 'PUT',
      { collectionId: collection, title: 'Empty', examOnly: false, revision: 0, questions: [], moved: [], removed: [only.id] }), 200)
    expect((await manage(staff.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 1 })).status).toBe(409)
  })

  it('keeps a question with 26 options and long text, and names the request size past one batch', async () => {
    const staff = await owner('wide-question-owner')
    const collection = await collectionOf(staff.cookie)
    const setId = newId()
    const options = optionLetters.map((letter, index) => ({ text: `Option ${letter}`, correct: index === 25, feedback: 'f'.repeat(itemLimits.feedbackChars) }))
    expect(options).toHaveLength(26)
    const wide: Question = {
      id: newId(),
      item: {
        prompt: 'p'.repeat(itemLimits.promptChars), explanation: 'e'.repeat(itemLimits.explanationChars), hint: 'h'.repeat(itemLimits.hintChars),
        interaction: { kind: 'choice', multiple: false, options: options.map((option, index) => ({ id: optionLetters[index]!.toLowerCase(), ...option })) },
      },
    }
    const written: Question = { id: newId(), item: { prompt: 'Explain.', interaction: { kind: 'extendedText', reference: 'r'.repeat(itemLimits.referenceChars) } } }
    const body = practiceSetSave({ collectionId: collection, title: 'Wide', questions: [wide, written], revision: null })
    expect(jsonBytes(body)).toBeLessThanOrEqual(practiceSetLimits.batchBytes)
    await expectStatus(manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', body), 200)
    expect((await draftQuestions(staff.cookie, setId)).questions).toEqual([wide, written])

    const tooMany = { ...wide, id: newId(), item: { ...wide.item, interaction: { kind: 'choice', options: [...options, { text: 'Option 27' }] } } }
    const tooLong = { ...wide, id: newId(), item: { ...wide.item, prompt: 'p'.repeat(itemLimits.promptChars + 1) } }
    for (const refused of [tooMany, tooLong]) {
      expect((await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT',
        { collectionId: collection, title: 'Wide', revision: 0, questions: [{ ...refused, position: 2 }], moved: [], removed: [] })).status).toBe(400)
    }
    const oversized = practiceSetSave({ collectionId: collection, title: 'Wide', revision: 0, questions: Array.from({ length: 8 }, () => ({ ...wide, id: newId() })) })
    expect(jsonBytes(oversized)).toBeGreaterThan(practiceSetLimits.batchBytes)
    expect(await json(await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', oversized), 413)).toEqual({ error: 'practice_set_batch_too_large', maxBytes: practiceSetLimits.batchBytes })

    // Large questions come back a few to a page, so a page stays within its bytes.
    const large = Array.from({ length: 12 }, () => ({ ...wide, id: newId() }))
    const largeSet = newId()
    await saveInBatches(staff.cookie, largeSet, null, { collectionId: collection, title: 'Large', questions: positioned(large), moved: [], removed: [] })
    const pagedLarge = await draftQuestions(staff.cookie, largeSet)
    expect(pagedLarge.questions.map(entry => entry.id)).toEqual(large.map(entry => entry.id))
    expect(pagedLarge.pages).toBeGreaterThan(1)

    // Learners see all 26 options of the release, without the key.
    await expectStatus(manage(staff.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const learner = await signedIn('wide-question-learner', { permissions: practising })
    const { attempt } = await json(await attemptStart(learner.cookie, { slug: setId, version: 1 }).response)
    expect(attempt.currentQuestion.question.item.interaction.options.map((option: { id: string }) => option.id))
      .toEqual(optionLetters.map(letter => letter.toLowerCase()))
    expect(await json(await call(`${api}/catalog/sets?set=${setId}`, { cookie: learner.cookie }))).toMatchObject({ sets: [{ slug: setId, questionCount: 2 }], nextCursor: null })
  })
})
