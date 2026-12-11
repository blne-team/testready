import { env } from 'cloudflare:workers'
import { newId, practiceSetLimits, questionImageLimits } from '@testready/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { removeUnusedQuestionImages } from '../src/catalog/question-images'
import { api, call, expectStatus, json, manage, upload } from './helpers/api'
import { owner, question, signedIn } from './helpers/fixtures'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))

afterEach(() => { vi.useRealTimers() })

/** A staff member's collection with one practice set draft, and helpers to upload and save images for it. */
async function collectionWithImages() {
  const staff = await owner()
  const collection = newId()
  const resource = newId()
  await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT',
    { title: 'Image collection', audience: 'signed_in', groupIds: [], revision: null }), 200)
  const put = (id: string, bytes: Uint8Array = png, cookie = staff.cookie, into = collection) =>
    upload(`${api}/manager/collections/${into}/question-images/${id}`, cookie, 'image/png', bytes, 'PUT')
  const save = (questions: object[], revision: number | null) =>
    manage(staff.cookie, `/resources/${resource}`, 'PUT', { collectionId: collection, title: 'Diagrams', questions, revision })
  return { staff, collection, resource, put, save }
}

describe('question images', () => {
  it('stores images for staff, then serves them to learners once a published set shows them', async () => {
    const { staff, collection, resource, put, save } = await collectionWithImages()
    const learner = await signedIn('image-learner', { permissions: ['practice.view', 'practice.submit'] })
    const image = newId()
    await expectStatus(put(image), 204)
    const staffCopy = await call(`${api}/manager/question-images/${image}`, { cookie: staff.cookie })
    expect([staffCopy.status, staffCopy.headers.get('Content-Type')]).toEqual([200, 'image/png'])
    expect(staffCopy.headers.get('Cache-Control')).toContain('immutable')
    expect(new Uint8Array(await staffCopy.arrayBuffer())).toEqual(png)

    // Only image bytes, only by staff who may edit the collection, and an id is never moved to another collection.
    expect((await put(newId(), new TextEncoder().encode('not an image at all'))).status).toBe(400)
    expect((await put(newId(), png, learner.cookie)).status).toBe(403)
    const elsewhere = newId()
    await expectStatus(manage(staff.cookie, `/collections/${elsewhere}`, 'PUT', { title: 'Other', audience: 'signed_in', groupIds: [], revision: null }), 200)
    expect((await put(image, png, staff.cookie, elsewhere)).status).toBe(404)

    // A draft names only images uploaded to its collection, with a bounded description.
    const pictured = { ...question('Refer to the image. Which meter reading is shown?'), image: { id: image, description: 'A meter reading 42 ohms' } }
    expect((await save([{ ...pictured, image: { id: newId(), description: '' } }], null)).status).toBe(409)
    expect((await save([{ ...pictured, image: { id: image, description: 'x'.repeat(questionImageLimits.descriptionChars + 1) } }], null)).status).toBe(400)
    await expectStatus(save([pictured], null), 200)
    expect((await json(await manage(staff.cookie, `/resources/${resource}`))).resource.questions[0].image)
      .toEqual({ id: image, description: 'A meter reading 42 ohms' })
    // The first upload of an id fixes its bytes; a repeat is a retry and changes nothing.
    const reversed = Uint8Array.from(png).reverse()
    reversed.set(png.subarray(0, 12))
    await expectStatus(put(image, reversed), 204)
    expect(new Uint8Array(await (await env.QUESTION_MEDIA.get(image))!.arrayBuffer())).toEqual(png)

    // Learners see it only once the set and its collection are published.
    const learnerCopy = () => call(`${api}/catalog/images/${image}`, { cookie: learner.cookie })
    expect((await learnerCopy()).status).toBe(404)
    await expectStatus(manage(staff.cookie, `/resources/${resource}/publish`, 'POST', { revision: 0 }), 200)
    expect((await learnerCopy()).status).toBe(404)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await learnerCopy()).status).toBe(200)
    const { attempt } = await json(await call(`${api}/practice/attempts/${newId()}`, { cookie: learner.cookie, method: 'PUT', body: { slug: resource, version: 1 } }))
    expect(attempt.currentQuestion.question.image).toEqual({ id: image, description: 'A meter reading 42 ohms' })
  })

  it('removes images no draft or release names once their claim window passes', async () => {
    const { put, save } = await collectionWithImages()
    const [kept, unused] = [newId(), newId()]
    await expectStatus(put(kept), 204)
    await expectStatus(put(unused), 204)
    await expectStatus(save([{ ...question(`Mentioning ${unused} in text is not an attachment`), image: { id: kept, description: '' } }], null), 200)

    await removeUnusedQuestionImages(env)
    expect(await env.QUESTION_MEDIA.head(unused)).not.toBeNull()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + questionImageLimits.claimMs + 1)
    await removeUnusedQuestionImages(env)
    expect(await env.QUESTION_MEDIA.head(unused)).toBeNull()
    expect(await env.QUESTION_MEDIA.head(kept)).not.toBeNull()
    expect(await env.DB.prepare('SELECT id FROM question_images WHERE id IN (?, ?)').bind(kept, unused).all()).toMatchObject({ results: [{ id: kept }] })
  })

  it('accepts a set of up to the question limit', async () => {
    const { save } = await collectionWithImages()
    const questions = Array.from({ length: practiceSetLimits.questions }, (_, index) => question(`Question ${index + 1}`))
    await expectStatus(save(questions, null), 200)
    expect((await save([...questions, question()], 0)).status).toBe(400)
  })
})
