import { env } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deckLimits, lectureImageLimits, newId, type LectureSlide, type SlideVisual } from '@testready/shared'
import app from '../src/app'
import { removeUnusedBoardImages } from '../src/learning/board-images'
import { api, call, expectStatus, json, manage, origin, streamStatus, upload } from './helpers/api'
import { simpleDeck, slideFields } from './helpers/decks'
import { count, signedIn, sql } from './helpers/fixtures'
import { generatedImage, imageProvider } from './helpers/image-provider'
import { author, learningFixture } from './helpers/learning'

import { seedModelProfile } from './helpers/ai'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const show = (visual: SlideVisual): LectureSlide => ({ ...slideFields('Visual'), layout: 'visual', caption: '', visual })
const png = Uint8Array.from(atob(generatedImage.split(',')[1]!), character => character.charCodeAt(0))

describe('lecture deck authoring', () => {
  it('requires a deck to publish and saves a validated deck at the expected revision', async () => {
    const { lectureInput, author: staffAuthor } = await learningFixture()
    const path = `/lectures/${newId()}`
    await expectStatus(staffAuthor(path, 'PUT', lectureInput), 200)
    expect((await json(await staffAuthor(path))).lecture.deck).toBeNull()
    await expectStatus(staffAuthor(path, 'PATCH', { revision: 0, action: 'publish' }), 409)
    const deck = simpleDeck()
    const saved = await json(await staffAuthor(`${path}/deck`, 'PUT', { revision: 0, deck }))
    expect(saved.lecture).toMatchObject({ revision: 1, publishedRevision: null, items: [], deck })
    expect(await json(await staffAuthor(`${path}/deck`, 'PUT', { revision: 0, deck }), 409)).toEqual({ error: 'management_conflict' })
    await expectStatus(staffAuthor(path, 'PATCH', { revision: 1, action: 'publish' }), 200)
  })

  it('identifies invalid layout budgets, focus names, ordering and repeated questions by path', async () => {
    const { lectureId, practice, revision, author: staffAuthor } = await learningFixture()
    const path = `/lectures/${lectureId}/deck`
    const validate = async (slides: unknown[]) => (await json(await staffAuthor(path, 'PUT', { revision, deck: { slides } }), 400)).issues
    const { slides } = simpleDeck()
    expect(await validate([slides[0], { ...slides[1], points: ['a'.repeat(deckLimits.pointChars + 1)] }, ...slides.slice(2)]))
      .toEqual([expect.stringContaining('deck.slides.1.points.0:')])
    expect(await validate([slides[0], { ...slides[1], narration: [{ say: 'Short.', focus: 'point:3' }] }, ...slides.slice(2)]))
      .toEqual([expect.stringContaining('deck.slides.1.narration: A beat names "point:3"'), expect.stringContaining('The narration is shorter')])
    expect(await validate([slides[1], slides[0], ...slides.slice(2)]))
      .toEqual([expect.stringContaining('deck.slides.0: The first slide must use the title layout')])
    const question = { slug: practice.resource, version: 1, id: practice.questions[1]!.id }
    expect(await validate([...slides, { ...slideFields(), layout: 'quiz', question }, { ...slideFields(), layout: 'quiz', question }]))
      .toEqual([expect.stringContaining('Each question is asked at most once')])
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.revision).toBe(revision)
  })

  it('checks slide clips, section references and quiz releases at save and publication', async () => {
    const fixture = await learningFixture()
    const { lectureId, revision, staff, lectureDetails, reference, unlinkedSection, practice, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    const save = (deck: ReturnType<typeof simpleDeck>, at = revision) => staffAuthor(`${path}/deck`, 'PUT', { revision: at, deck })
    const quiz = { ...slideFields(), layout: 'quiz' as const, question: { slug: practice.resource, version: 1, id: practice.questions[1]!.id } }
    await expectStatus(save(simpleDeck({ ...quiz, question: { ...quiz.question, id: practice.questions[0]!.id } })), 409)
    await expectStatus(save(simpleDeck({ ...quiz, question: { ...quiz.question, version: 99 } })), 409)
    await expectStatus(save(simpleDeck({ ...quiz, sources: [{ ...reference, sectionId: unlinkedSection }] })), 409)
    await expectStatus(save(simpleDeck(show({ kind: 'clip', startMs: 0 }))), 409)
    const recording = new TextEncoder().encode('\u0000\u0000\u0000\u0014ftypisom-fixture')
    const { lecture: uploaded } = await json(await upload(`${api}/learning/authoring${path}/media?revision=${revision}&duration=40000`,
      staff.cookie, 'video/mp4', recording, 'PUT'), 201)
    await expectStatus(save(simpleDeck(show({ kind: 'clip', startMs: 40_000 })), uploaded.revision), 409)
    const clip = show({ kind: 'clip', startMs: 35_000 })
    const { lecture: written } = await json(await save(simpleDeck(clip, { ...quiz, sources: [reference] }), uploaded.revision))
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: written.revision }), 409)
    const media = { ...uploaded.media, cues: [{ startMs: 0, endMs: 900, text: 'Winding method' }] }
    const { lecture } = await json(await staffAuthor(path, 'PUT', { ...lectureDetails, revision: written.revision, media }))
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: lecture.revision }), 200)
    await sql("UPDATE learning_lectures SET revision = revision + 1, draft = json_set(draft, '$.media.durationMs', 1000) WHERE id = ?", lectureId)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: lecture.revision + 1 }), 409)
  })

  it('treat a question as the same in every release of its set, for the checkpoint and for repeats', async () => {
    const { lectureId, revision, staff, practice, author: staffAuthor } = await learningFixture()
    // The checkpoint pins the set's first release and asks its first question; the set is then released again.
    const [checked, other] = practice.questions
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}`, 'PUT',
      { collectionId: practice.collection, title: 'Practice set', revision: 0, questions: practice.questions }), 200)
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 1 }), 200)
    const quiz = (version: number, id: string) => ({ ...slideFields(), layout: 'quiz' as const, question: { slug: practice.resource, version, id } })
    const save = (...slides: LectureSlide[]) => staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision, deck: simpleDeck(...slides) })
    // The checkpoint's question in the newer release would give its key away before the checkpoint.
    expect(await json(await save(quiz(2, checked!.id)), 409)).toEqual({ error: 'learning_sources_changed' })
    // One question in two releases is asked twice.
    expect((await json(await save(quiz(1, other!.id), quiz(2, other!.id)), 400)).issues)
      .toEqual([expect.stringContaining('Each question is asked at most once')])
    expect((await json(await save(quiz(2, other!.id)))).lecture.deck.slides.at(-2).question).toEqual({ slug: practice.resource, version: 2, id: other!.id })
  })
})

describe('lecture images', () => {
  it('uploads and serves a slide image to authors and authorized readers, and sweeps unused claims', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, peer, lectureId, revision, lectureInput, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`, images = `${api}/learning/authoring${path}/images`
    const shown = newId(), pending = newId(), foreign = newId(), other = newId()
    const put = (id: string, bytes: Uint8Array = png, cookie = staff.cookie) => upload(`${images}/${id}`, cookie, 'image/png', bytes, 'PUT')
    const get = (id: string, cookie: string) => call(`${images}/${id}`, { cookie })
    await expectStatus(put(shown, new Uint8Array(20)), 400)
    await expectStatus(put(shown, new Uint8Array(lectureImageLimits.bytes + 1)), 413)
    await expectStatus(put(shown, png, reader.cookie), 403)
    await expectStatus(put(shown), 204)
    await expectStatus(put(pending), 204)
    const object = (id: string) => env.DB.prepare('SELECT object_key FROM lecture_images WHERE lecture_id = ? AND id = ?')
      .bind(lectureId, id).first<string>('object_key')
    const keptKey = (await object(shown))!
    const pendingKey = (await object(pending))!
    const replacement = Uint8Array.from(png)
    replacement[replacement.length - 1] = replacement[replacement.length - 1]! ^ 1
    await expectStatus(put(shown, replacement), 204)
    expect(await object(shown)).toBe(keptKey)
    expect(await streamStatus(get(shown, staff.cookie))).toBe(200)
    expect(await streamStatus(get(shown, reader.cookie))).toBe(404)
    await expectStatus(staffAuthor(`/lectures/${other}`, 'PUT', lectureInput), 200)
    await expectStatus(upload(`${api}/learning/authoring/lectures/${other}/images/${foreign}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    const deckWithImage = (id: string) => simpleDeck(show({ kind: 'image', media: id, alt: 'A winding diagram.' }))
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision, deck: deckWithImage(foreign) }), 409)
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision, deck: deckWithImage(shown) }), 200)
    expect(await streamStatus(get(shown, reader.cookie))).toBe(404)
    await expectStatus(staffAuthor(path, 'PATCH', { revision: revision + 1, action: 'publish' }), 200)
    const loaded = await get(shown, reader.cookie)
    expect(loaded.status).toBe(200)
    expect(loaded.headers.get('Content-Type')).toBe('image/png')
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(png)
    expect(await streamStatus(get(shown, peer.cookie))).toBe(404)
    expect(await streamStatus(get(pending, reader.cookie))).toBe(404)
    // Referenced by the publication only, after a replacement deck is saved.
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision: revision + 1, deck: simpleDeck() }), 200)
    vi.setSystemTime(Date.now() + lectureImageLimits.claimMs + 1000)
    try {
      await removeUnusedBoardImages(env)
      expect(await streamStatus(get(shown, reader.cookie))).toBe(200)
      expect(await streamStatus(get(pending, staff.cookie))).toBe(404)
      expect(await env.BOARD_MEDIA.head(pendingKey)).toBeNull()
      await expectStatus(staffAuthor(path, 'PATCH', { revision: revision + 2, action: 'publish' }), 200)
      await removeUnusedBoardImages(env)
      expect(await env.BOARD_MEDIA.head(keptKey)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('generates through the configured image provider with both author and image permissions', async () => {
    const { staff, reader, lectureId, author: staffAuthor } = await learningFixture()
    const path = `/lectures/${lectureId}/images`
    const body = { prompt: 'Draw two coils around a shared magnetic core.' }
    await expectStatus(author(reader.cookie, path, 'POST', body), 403)
    const editor = await signedIn('image-editor', { role: 'manager', management: ['content.read', 'content.write'] })
    await expectStatus(author(editor.cookie, path, 'POST', body), 403)
    const ctx = createExecutionContext()
    const withoutImage = await app.fetch(new Request(`${origin}${api}/learning/authoring${path}`, {
      method: 'POST', headers: { Origin: origin, Cookie: staff.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), { ...env, AI_CAPABILITIES: '{}' }, ctx)
    expect(await json(withoutImage, 503)).toEqual({ error: 'image_provider_unavailable' })
    const { id } = await json(await staffAuthor(path, 'POST', body))
    expect(imageProvider.prompts).toEqual([body.prompt])
    expect(await streamStatus(staffAuthor(`${path}/${id}`))).toBe(200)
  })

  it('hold at most the lecture\'s image limit, counting new images and those the lecture uses', async () => {
    const { staff, lectureId } = await learningFixture()
    const images = `${api}/learning/authoring/lectures/${lectureId}/images`
    const put = (id: string) => upload(`${images}/${id}`, staff.cookie, 'image/png', png, 'PUT')
    const ids = Array.from({ length: lectureImageLimits.perLecture }, () => newId())
    for (const id of ids) await expectStatus(put(id), 204)
    expect(await json(await put(newId()), 409)).toEqual({ error: 'image_limit' })
    // A retried upload is the same image, and keeps its first bytes.
    await expectStatus(put(ids[0]!), 204)
    expect(await count('SELECT COUNT(*) AS count FROM lecture_images WHERE lecture_id = ?', lectureId)).toBe(lectureImageLimits.perLecture)
  })
})
