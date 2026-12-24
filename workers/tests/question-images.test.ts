import { env } from 'cloudflare:workers'
import { newId, questionImageLimits, siteLimitDefaults, storedFileLimits, type Question } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { call, expectStatus, json, streamStatus, upload } from './helpers/api'
import { count, practiceSetSave, question } from './helpers/fixtures'
import { afterWindow } from './helpers/materials'
import { organization, type TestMember } from './helpers/organizations'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))

/** An organization with a collection, and ways to upload images to it, save practice sets that show them and see them. */
async function collectionWithImages() {
  const org = await organization()
  const collection = await org.collection()
  const put = (image: string, bytes: Uint8Array = png, who: TestMember = org.owner, into = collection) =>
    upload(org.path(`/collections/${into}/question-images/${image}`), who.cookie, 'image/png', bytes, 'PUT')
  const save = (set: string, questions: Question[], revision: number | null, examOnly = false) =>
    org.call(org.owner, `/practice-sets/${set}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Diagrams', questions, examOnly, revision }))
  const publish = (set: string, revision = 0) => expectStatus(org.call(org.owner, `/practice-sets/${set}/publication`, 'PUT', { revision }), 200)
  const seen = (who: TestMember, image: string) => streamStatus(org.call(who, `/question-images/${image}`))
  return { org, collection, put, save, publish, seen }
}
const pictured = (image: string, description = 'A meter reading 42 ohms') => ({ ...question('Which meter reading is shown?'), image: { id: image, description } })

describe('question images', () => {
  it('are stored for staff, then shown to learners once a released set of an open collection shows them', async () => {
    const { org, collection, put, save, publish, seen } = await collectionWithImages()
    const [learner, set, image] = [await org.member('learner', 'learner'), newId(), newId()]
    await expectStatus(put(image), 204)
    // Staff read it at the one route learners use, before any draft names it.
    const staffCopy = await org.call(org.owner, `/question-images/${image}`)
    expect([staffCopy.status, staffCopy.headers.get('Content-Type')]).toEqual([200, 'image/png'])
    expect(staffCopy.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect(new Uint8Array(await staffCopy.arrayBuffer())).toEqual(png)

    // Only image bytes, only by staff who may edit the collection, and an id is never moved to another collection.
    expect(await streamStatus(put(newId(), new TextEncoder().encode('not an image at all')))).toBe(400)
    expect(await streamStatus(put(newId(), png, learner))).toBe(403)
    expect(await streamStatus(put(image, png, org.owner, await org.collection()))).toBe(404)

    // A draft names only images uploaded to its collection, with a bounded description.
    expect(await json(await save(set, [pictured(newId())], null), 409)).toEqual({ error: 'source_unavailable' })
    expect(await streamStatus(save(set, [pictured(image, 'x'.repeat(questionImageLimits.descriptionChars + 1))], null))).toBe(400)
    await expectStatus(save(set, [pictured(image)], null), 200)
    // The first upload of an id fixes its bytes: the same bytes again are a retry, other bytes are refused.
    await expectStatus(put(image), 204)
    const reversed = Uint8Array.from(png).reverse()
    reversed.set(png.subarray(0, 12))
    expect(await json(await put(image, reversed), 409)).toEqual({ error: 'stored_file_conflict' })

    expect(await seen(learner, image)).toBe(404)
    await publish(set)
    expect(await seen(learner, image)).toBe(404)
    await org.open(collection)
    expect(await seen(learner, image)).toBe(200)
    // Someone who learns nothing here, or whose role ended with the collection's, sees none.
    expect(await seen(await org.member('visitor'), image)).toBe(404)
    await org.open(collection, false)
    expect(await seen(learner, image)).toBe(404)
  })

  it('of a set kept for exams are shown only where a published exam draws from it', async () => {
    const { org, collection, put, save, publish, seen } = await collectionWithImages()
    const [learner, set, image, exam] = [await org.member('learner', 'learner'), newId(), newId(), newId()]
    await expectStatus(put(image), 204)
    await expectStatus(save(set, [pictured(image)], null, true), 200)
    await publish(set)
    await org.open(collection)
    expect(await seen(learner, image)).toBe(404)
    await expectStatus(org.call(org.owner, `/exams/${exam}`, 'PUT', { collectionId: collection, title: 'Final', minutes: 60, passPercent: 70, sections: [{ setId: set, count: 1 }], revision: null }), 200)
    expect(await seen(learner, image)).toBe(404)
    await expectStatus(org.call(org.owner, `/exams/${exam}/publication`, 'PUT', { revision: 0 }), 200)
    expect(await seen(learner, image)).toBe(200)
    // Someone let into this exam alone sees it there.
    const guest = await org.member('guest')
    expect(await seen(guest, image)).toBe(404)
    await org.give(guest.id, 'preview-reader', exam)
    expect(await seen(guest, image)).toBe(200)
  })

  it('stay in an attempt that showed them, while it opens for its learner alone', async () => {
    const { org, collection, put, save, publish, seen } = await collectionWithImages()
    const [alice, bob, set, image, exam] = [await org.member('alice', 'learner'), await org.member('bob', 'learner'), newId(), newId(), newId()]
    await expectStatus(put(image), 204)
    await expectStatus(save(set, [pictured(image)], null, true), 200)
    await publish(set)
    await org.open(collection)
    await expectStatus(org.call(org.owner, `/exams/${exam}`, 'PUT', { collectionId: collection, title: 'Final', minutes: 60, passPercent: 70, sections: [{ setId: set, count: 1 }], revision: null }), 200)
    await expectStatus(org.call(org.owner, `/exams/${exam}/publication`, 'PUT', { revision: 0 }), 200)
    await expectStatus(org.call(alice, `/practice/attempts/${newId()}`, 'PUT', { kind: 'exam', examId: exam, revision: 0 }), 200)
    // Withdrawn, the exam shows its questions to nobody new; Alice may still go over hers.
    await expectStatus(org.call(org.owner, `/exams/${exam}/publication`, 'DELETE'), 200)
    expect([await seen(alice, image), await seen(bob, image)]).toEqual([200, 404])
    await org.open(collection, false)
    expect(await seen(alice, image)).toBe(404)
  })

  it('go when no draft or release names them', async () => {
    const { org, put, save } = await collectionWithImages()
    const [kept, unused] = [newId(), newId()]
    await expectStatus(put(kept), 204)
    await expectStatus(put(unused), 204)
    await expectStatus(save(newId(), [{ ...question(`Mentioning ${unused} in text is not an attachment`), image: { id: kept, description: '' } }], null), 200)
    await afterWindow(() => removeUnusedFiles(env))
    expect(await env.FILES.head(`${org.id}/${unused}`)).toBeNull()
    expect(await env.FILES.head(`${org.id}/${kept}`)).not.toBeNull()
    expect(await count('SELECT COUNT(*) AS count FROM question_images WHERE organization_id = ?', org.id)).toBe(1)
  })

  it('may be as large as the organization allows, which is named past it', async () => {
    const { org, put } = await collectionWithImages()
    // A PNG signature followed by bytes: the size is what is checked, before anything is stored.
    const sized = (bytes: number) => {
      const image = new Uint8Array(bytes)
      image.set(png.subarray(0, 16))
      return image
    }
    await expectStatus(put(newId(), sized(8_000_000)), 204)
    const refused = newId()
    expect(await json(await put(refused, sized(siteLimitDefaults.uploadBytes + 1)), 413)).toEqual({ error: 'file_too_large', maxBytes: siteLimitDefaults.uploadBytes })
    expect(await env.FILES.head(`${org.id}/${refused}`)).toBeNull()
  })

  it('are served, whole, ranged and HEAD, as securely as every API response', async () => {
    const { org, put } = await collectionWithImages()
    const image = newId()
    await expectStatus(put(image), 204)
    const served = (headers: Record<string, string> = {}, method = 'GET') => call(org.path(`/question-images/${image}`), { cookie: org.owner.cookie, headers, method })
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
