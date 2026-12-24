import { env } from 'cloudflare:workers'
import { newId, questionImageLimits, siteLimitDefaults, storedFileLimits, type Question } from '@testready/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { api, call, expectStatus, json, manage, streamStatus, upload } from './helpers/api'
import { owner, practiceSetSave, question, signedIn, practising } from './helpers/fixtures'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))

afterEach(() => { vi.useRealTimers() })

/** A staff member's collection with one practice set draft, and helpers to upload and save images for it. */
async function collectionWithImages() {
  const staff = await owner()
  const collection = newId()
  const setId = newId()
  await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT',
    { title: 'Image collection', audience: 'signed_in', groupIds: [], revision: null }), 200)
  const put = (id: string, bytes: Uint8Array = png, cookie = staff.cookie, into = collection) =>
    upload(`${api}/manager/collections/${into}/question-images/${id}`, cookie, 'image/png', bytes, 'PUT')
  const save = (questions: Question[], revision: number | null) =>
    manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Diagrams', questions, revision }))
  return { staff, collection, setId, put, save }
}

describe('question images', () => {
  it('stores images for staff, then serves them to learners once a published set shows them', async () => {
    const { staff, collection, setId, put, save } = await collectionWithImages()
    const learner = await signedIn('image-learner', { permissions: practising })
    const image = newId()
    await expectStatus(put(image), 204)
    // Staff read it at the one route learners use, before any draft names it.
    const staffCopy = await call(`${api}/catalog/images/${image}`, { cookie: staff.cookie })
    expect([staffCopy.status, staffCopy.headers.get('Content-Type')]).toEqual([200, 'image/png'])
    expect(staffCopy.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect(new Uint8Array(await staffCopy.arrayBuffer())).toEqual(png)

    // Only image bytes, only by staff who may edit the collection, and an id is never moved to another collection.
    expect(await streamStatus(put(newId(), new TextEncoder().encode('not an image at all')))).toBe(400)
    expect(await streamStatus(put(newId(), png, learner.cookie))).toBe(403)
    const elsewhere = newId()
    await expectStatus(manage(staff.cookie, `/collections/${elsewhere}`, 'PUT', { title: 'Other', audience: 'signed_in', groupIds: [], revision: null }), 200)
    expect(await streamStatus(put(image, png, staff.cookie, elsewhere))).toBe(404)

    // A draft names only images uploaded to its collection, with a bounded description.
    const pictured = { ...question('Refer to the image. Which meter reading is shown?'), image: { id: image, description: 'A meter reading 42 ohms' } }
    expect(await streamStatus(save([{ ...pictured, image: { id: newId(), description: '' } }], null))).toBe(409)
    expect(await streamStatus(save([{ ...pictured, image: { id: image, description: 'x'.repeat(questionImageLimits.descriptionChars + 1) } }], null))).toBe(400)
    await expectStatus(save([pictured], null), 200)
    expect((await json(await manage(staff.cookie, `/practice-sets/${setId}`))).questions[0].image)
      .toEqual({ id: image, description: 'A meter reading 42 ohms' })
    // The first upload of an id fixes its bytes: the same bytes again are a retry, other bytes are refused.
    await expectStatus(put(image), 204)
    const reversed = Uint8Array.from(png).reverse()
    reversed.set(png.subarray(0, 12))
    expect(await json(await put(image, reversed), 409)).toEqual({ error: 'stored_file_conflict' })
    expect(new Uint8Array(await (await env.FILES.get(image))!.arrayBuffer())).toEqual(png)

    // Learners see it only once the set and its collection are published.
    const learnerCopy = () => call(`${api}/catalog/images/${image}`, { cookie: learner.cookie })
    expect(await streamStatus(learnerCopy())).toBe(404)
    await expectStatus(manage(staff.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 0 }), 200)
    expect(await streamStatus(learnerCopy())).toBe(404)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await streamStatus(learnerCopy())).toBe(200)
    const { attempt } = await json(await call(`${api}/practice/attempts/${newId()}`, { cookie: learner.cookie, method: 'PUT', body: { slug: setId, version: 1 } }))
    expect(attempt.currentQuestion.question.image).toEqual({ id: image, description: 'A meter reading 42 ohms' })
  })

  it('removes images no draft or release names', async () => {
    const { put, save } = await collectionWithImages()
    const [kept, unused] = [newId(), newId()]
    await expectStatus(put(kept), 204)
    await expectStatus(put(unused), 204)
    await expectStatus(save([{ ...question(`Mentioning ${unused} in text is not an attachment`), image: { id: kept, description: '' } }], null), 200)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await env.FILES.head(unused)).toBeNull()
    expect(await env.FILES.head(kept)).not.toBeNull()
    expect(await env.DB.prepare('SELECT id FROM question_images WHERE id IN (?, ?)').bind(kept, unused).all()).toMatchObject({ results: [{ id: kept }] })
  })

  it('stores an image up to the site\'s upload limit and names the limit past it', async () => {
    const { put } = await collectionWithImages()
    // A PNG signature followed by bytes: the size is what is checked, at the route, before anything is stored.
    const sized = (bytes: number) => {
      const image = new Uint8Array(bytes)
      image.set(png.subarray(0, 16))
      return image
    }
    await expectStatus(put(newId(), sized(8_000_000)), 204)
    const refused = newId()
    expect(await json(await put(refused, sized(siteLimitDefaults.uploadBytes + 1)), 413))
      .toEqual({ error: 'file_too_large', maxBytes: siteLimitDefaults.uploadBytes })
    expect(await env.FILES.head(refused)).toBeNull()
  })

  it('secures stored objects, whole, ranged and HEAD, like every API response', async () => {
    const staff = await signedIn('owner', { role: 'owner' })
    const collection = newId()
    const image = newId()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Images', audience: 'signed_in', groupIds: [], revision: null }), 200)
    await expectStatus(upload(`${api}/manager/collections/${collection}/question-images/${image}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    const served = (headers: Record<string, string> = {}, method = 'GET') =>
      call(`${api}/catalog/images/${image}`, { cookie: staff.cookie, headers, method })
    for (const [response, status] of [[await served(), 200], [await served({ Range: 'bytes=0-3' }), 206], [await served({}, 'HEAD'), 200]] as const) {
      await response.arrayBuffer()
      expect(response.status).toBe(status)
      expect(response.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains')
    }
  })
})
