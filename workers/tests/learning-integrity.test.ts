import { seedModelProfile } from './helpers/ai'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@testready/shared'
import { api, call, expectStatus, json, manage, upload } from './helpers/api'
import { question, signedIn, sql, practiceSetSave } from './helpers/fixtures'
import { author, learningFixture, orderSyllabus, prepareNarration } from './helpers/learning'
import { lessonImage, sampleLesson, lessonSave } from './helpers/lessons'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))
afterEach(() => { vi.useRealTimers() })

describe('published learning stays as published', () => {
  it('keeps a published lecture where it was published until the move is published', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, learningId, moduleId, lectureId, lecturePath, learningPath, author: staffAuthor } = fixture
    const draftModule = newId()
    await expectStatus(staffAuthor(`/modules/${draftModule}`, 'PUT', { learningId, title: 'Drafts', description: '', revision: null }), 200)

    // Moving the draft into an unpublished module changes nothing learners see.
    expect((await json(await orderSyllabus(staffAuthor, learningId, [[moduleId, []], [draftModule, [lectureId]]]))).lectures[0].revision).toBe(2)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.moduleId).toBe(moduleId)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.lectures.map((lecture: { id: string; moduleId: string }) => [lecture.id, lecture.moduleId]))
      .toEqual([[lectureId, moduleId]])
    // The author's workspace shows where the draft now sits.
    expect((await json(await staffAuthor(`/learnings/${learningId}`))).workspace.lectures[0].moduleId).toBe(draftModule)

    // Publishing the move places the lecture in the unpublished module, which hides it until that module is published.
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    expect((await call(lecturePath, { cookie: reader.cookie })).status).toBe(404)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.lectures).toEqual([])
    await expectStatus(staffAuthor(`/modules/${draftModule}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.moduleId).toBe(draftModule)
  })

  it('never replaces the bytes of an image a lecture uses', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, lectureId, revision, author: staffAuthor } = fixture
    const image = newId()
    const put = (bytes: Uint8Array, id = image) => upload(`${api}/learning/authoring/lectures/${lectureId}/images/${id}`, staff.cookie, 'image/png', bytes, 'PUT')
    const altered = Uint8Array.from(png)
    altered[altered.length - 1] = altered[altered.length - 1]! ^ 1
    await expectStatus(put(png), 204)
    // A retried upload with the same bytes succeeds; other bytes under the id are refused, so the first upload's stay.
    await expectStatus(put(png), 204)
    expect(await json(await put(altered), 409)).toEqual({ error: 'stored_file_conflict' })
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, sampleLesson(lessonImage(image)))), 200)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)

    // Once a published lecture shows it, reusing the id cannot change what learners see.
    expect(await json(await put(altered), 409)).toEqual({ error: 'stored_file_conflict' })
    expect(new Uint8Array(await (await call(`${api}/learning/authoring/lectures/${lectureId}/images/${image}`, { cookie: reader.cookie })).arrayBuffer())).toEqual(png)
  })
})

describe('own learnings and collection access', () => {
  it('end editor access to an own learning when its owner leaves the collection\'s audience', async () => {
    const fixture = await learningFixture()
    const { staff, reader, readers, sourceCollection } = fixture
    await sql('INSERT INTO account_permissions (user_id, permission) VALUES (?, ?)', reader.id, 'learning.create')
    // A practice set in the group-restricted collection, so its stems are protected by that audience.
    const set = newId()
    const asked = question('A restricted stem')
    await expectStatus(manage(staff.cookie, `/practice-sets/${set}`, 'PUT', practiceSetSave({ collectionId: sourceCollection, title: 'Restricted set', questions: [asked], revision: null })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${set}/publish`, 'POST', { revision: 0 }), 200)
    const own = newId()
    const mine = (path: string) => author(reader.cookie, path)
    await expectStatus(author(reader.cookie, `/learnings/${own}`, 'PUT', {
      collectionId: sourceCollection, title: 'Mine', description: '', references: [], revision: null, owned: true,
    }), 200)
    const questions = `/learnings/${own}/questions?slug=${set}&version=1`
    expect((await json(await mine(questions))).questions).toEqual([{ id: asked.id, prompt: asked.item.prompt }])
    expect((await mine(`/learnings/${own}`)).status).toBe(200)

    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', readers, reader.id)
    expect((await mine(`/learnings/${own}`)).status).toBe(404)
    expect((await mine(questions)).status).toBe(404)
    expect((await author(reader.cookie, `/learnings/${own}`, 'PUT', { title: 'Renamed', description: '', references: [], revision: 0 })).status).toBe(404)
    // A staff learning's questions are no different: an author who cannot read the learning gets nothing.
    expect((await author((await signedIn('creator-elsewhere', { permissions: ['learning.view', 'learning.create'] })).cookie,
      `/learnings/${fixture.learningId}/questions?slug=${fixture.practice.slug}&version=1`)).status).toBe(404)
  })
})
