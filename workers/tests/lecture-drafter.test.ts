import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import app from '../src/app'
import { beforeEach, describe, expect, it } from 'vitest'
import { lectureDraftLimits, newId, type LectureDeck } from '@testready/shared'
import { api, call, expectStatus, json, manage, origin } from './helpers/api'
import { messageText, systemPrompt, toolCall } from './helpers/completion'
import { labelledDeck, spoken } from './helpers/decks'
import { count, grant, signedIn, sql } from './helpers/fixtures'
import { author, learningFixture } from './helpers/learning'
import { imageProvider } from './helpers/image-provider'
import { modelProvider } from './helpers/model-provider'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

function scriptDraft(result: unknown) {
  modelProvider.script(request => systemPrompt(request).startsWith('You are an expert teacher')
    ? { tool_calls: [toolCall('draft', 'submit_result', result)] } : undefined)
}

describe('lecture deck drafter', () => {
  it('resolves labels, keeps slide ids and quiz answers, and leaves the author canvas alone', async () => {
    const fixture = await learningFixture()
    const { reader, revision, lectureId, lecturePath, baseItem, reference, practice, author: staffAuthor } = fixture
    await fixture.publishAll()
    const recording = { id: newId(), contentType: 'video/mp4', durationMs: 3000, cues: [{ startMs: 100, endMs: 1000, text: 'The winding starts here.' }] }
    await sql("UPDATE learning_lectures SET draft = json_set(draft, '$.media', json(?)) WHERE id = ?", JSON.stringify(recording), lectureId)
    const result = labelledDeck()
    const clip = {
      title: 'Keep the original slide id', layout: 'concept', points: ['Watch the recording.'], callout: null,
      narration: [{ say: spoken, focus: 'visual' }], sources: ['S1', 'S999'], visual: { kind: 'clip', moment: 'T1' },
    }
    const quiz = { title: 'Check', layout: 'quiz', question: 'Q1', sources: ['S1'], narration: [{ say: spoken, focus: 'title' }] }
    scriptDraft({ slides: [result.slides[0], clip, result.slides[2], quiz, { ...quiz, question: 'Q999' }, result.slides.at(-1)] })
    const { lecture, unknown } = await json(await staffAuthor(`/lectures/${lectureId}/draft`, 'POST', { revision, instructions: 'Explain the winding.' }))
    expect(unknown).toEqual(['S999', 'Q999'])
    expect(lecture.items).toEqual([baseItem])
    expect(lecture.deck.slides[1]).toMatchObject({ id: fixture.deck.slides[1]!.id, visual: { kind: 'clip', startMs: 100 }, sources: [reference] })
    expect(lecture.deck.slides[3].question).toEqual({ slug: practice.resource, version: 1, id: practice.questions[1]!.id })
    const request = modelProvider.lastChat().body
    expect(systemPrompt(request)).toContain('Predict'.toLowerCase())
    expect(messageText(request.messages[1])).toContain('[T1]')
    expect(messageText(request.messages[1])).toContain('Explain the winding.')
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { revision: lecture.revision, action: 'publish' }), 200)
    const slideId = lecture.deck.slides[3].id
    await expectStatus(call(`${lecturePath}/quizzes/${slideId}`, { cookie: reader.cookie, method: 'PUT', body: { selected: 'AC' } }), 200)
    const again = await json(await staffAuthor(`/lectures/${lectureId}/draft`, 'POST', { revision: lecture.revision, instructions: '' }))
    expect(again.lecture.deck.slides.map((slide: { id: string }) => slide.id)).toEqual(lecture.deck.slides.map((slide: { id: string }) => slide.id))
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { revision: again.lecture.revision, action: 'publish' }), 200)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.quizzes)
      .toEqual([expect.objectContaining({ slideId, result: expect.objectContaining({ selected: 'AC' }) })])
  })

  it('generates the listed illustrations the slides show, bounded by the result schema, and saves their image ids', async () => {
    const { lectureId, revision, staff, author: staffAuthor } = await learningFixture()
    await grant(staff.id, 'images.generate')
    const result = labelledDeck()
    const listed = { prompt: 'Draw a labelled transformer core and its two windings.', alt: 'Two windings on one core.' }
    const unshown = { prompt: 'Draw a coil nobody shows.', alt: 'An unused coil.' }
    const illustration = {
      title: 'Primary and secondary windings', layout: 'visual', caption: 'Windings on a shared core.',
      narration: [{ say: spoken, focus: 'visual' }], sources: ['S1'], visual: { kind: 'illustration', illustration: 'I1' },
    }
    const missing = { ...illustration, title: 'Not listed', visual: { kind: 'illustration', illustration: 'I9' } }
    scriptDraft({ illustrations: [listed, unshown], slides: [...result.slides.slice(0, -1), illustration, missing, result.slides.at(-1)] })
    const path = `/lectures/${lectureId}/draft`
    const { lecture, unknown } = await json(await staffAuthor(path, 'POST', { instructions: '', revision }))
    expect(unknown).toEqual(['I9'])
    const { media } = lecture.deck.slides[3].visual
    expect(lecture.deck.slides[3].visual).toEqual({ kind: 'image', media, alt: listed.alt })
    expect(lecture.deck.slides).toHaveLength(result.slides.length + 1)
    expect(imageProvider.prompts).toEqual([listed.prompt])
    expect(await env.DB.prepare('SELECT id FROM lecture_images WHERE lecture_id = ?').bind(lectureId).first('id')).toBe(media)
    await expectStatus(staffAuthor(path, 'POST', { instructions: '', revision }), 409)

    // The model is told the limit in the result tool's schema; a result over it is refused without generating any image.
    const schema = modelProvider.lastChat().body.tools!.find(tool => tool.function.name === 'submit_result')!
    expect(schema).toMatchObject({ function: { parameters: { properties: { illustrations: { maxItems: lectureDraftLimits.illustrations } } } } })
    scriptDraft({ illustrations: Array(lectureDraftLimits.illustrations + 1).fill(listed), slides: [...result.slides.slice(0, -1), illustration, result.slides.at(-1)] })
    expect(await json(await staffAuthor(path, 'POST', { instructions: '', revision: lecture.revision }), 502))
      .toEqual({ error: 'ai_completion_failed' })
    expect(imageProvider.prompts).toHaveLength(1)
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.revision).toBe(lecture.revision)
  })

  it('keeps a draft whose illustration could not be made, without it, and reports its label', async () => {
    const { lectureId, revision, staff, author: staffAuthor } = await learningFixture()
    await grant(staff.id, 'images.generate')
    const result = labelledDeck()
    const listed = { prompt: 'Draw a labelled transformer core and its two windings.', alt: 'Two windings on one core.' }
    const illustrated = {
      title: 'Primary and secondary windings', layout: 'visual', caption: 'Windings on a shared core.',
      narration: [{ say: spoken, focus: 'visual' }], sources: ['S1'], visual: { kind: 'illustration', illustration: 'I1' },
    }
    const concept = { ...result.slides[1], visual: { kind: 'illustration', illustration: 'I1' }, narration: [{ say: spoken, focus: 'visual' }] }
    scriptDraft({ illustrations: [listed], slides: [result.slides[0], concept, ...result.slides.slice(2, -1), illustrated, result.slides.at(-1)] })
    imageProvider.available = false
    const { lecture, unknown } = await json(await staffAuthor(`/lectures/${lectureId}/draft`, 'POST', { instructions: '', revision }))
    // One illustration, shown twice, is asked for (the provider's client retries a failure).
    expect(new Set(imageProvider.prompts)).toEqual(new Set([listed.prompt]))
    expect(unknown).toEqual(['I1'])
    // The visual slide goes; the concept slide stays without its visual, and its beat about it speaks to the whole slide.
    expect(lecture).toMatchObject({ revision: revision + 1 })
    expect(lecture.deck.slides).toHaveLength(result.slides.length)
    expect(lecture.deck.slides[1]).toMatchObject({ visual: null, narration: [{ say: spoken, focus: null }] })
    expect(await count('SELECT COUNT(*) AS count FROM lecture_images WHERE lecture_id = ?', lectureId)).toBe(0)
  })

  it('offers no question the checkpoint asks, also from a release of its set after the one the checkpoint pinned', async () => {
    const { lectureId, revision, staff, practice, author: staffAuthor } = await learningFixture()
    const [checked, other, ...rest] = practice.questions
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}`, 'PUT', { collectionId: practice.collection, title: 'Practice set', revision: 0,
      questions: [{ ...checked!, stem: 'Revised checkpoint question' }, { ...other!, stem: 'Revised quiz question' }, ...rest] }), 200)
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 1 }), 200)
    const result = labelledDeck()
    scriptDraft({ slides: [...result.slides.slice(0, -1),
      { title: 'Check', layout: 'quiz', question: 'Q1', sources: [], narration: [{ say: spoken, focus: 'title' }] }, result.slides.at(-1)] })
    const { lecture } = await json(await staffAuthor(`/lectures/${lectureId}/draft`, 'POST', { revision, instructions: '' }))
    const prompt = messageText(modelProvider.lastChat().body.messages[1])
    expect(prompt).toContain('Revised quiz question')
    expect(prompt).not.toContain('Revised checkpoint question')
    expect(lecture.deck.slides.at(-2).question).toEqual({ slug: practice.resource, version: 2, id: other!.id })
  })

  it('rejects malformed output, checks sources again on save and never asks an unavailable image provider', async () => {
    const { lectureId, reader, materialId, revision, staff, author: staffAuthor } = await learningFixture()
    const path = `/lectures/${lectureId}/draft`
    const body = { instructions: '', revision }
    expect((await author(reader.cookie, path, 'POST', body)).status).toBe(403)
    scriptDraft({ slides: [] })
    expect(await json(await staffAuthor(path, 'POST', body), 502)).toEqual({ error: 'ai_completion_failed' })
    const result = labelledDeck()
    const invalid = { ...result.slides[1], narration: [{ say: 'Too short', focus: 'visual' }] }
    scriptDraft({ slides: [result.slides[0], invalid, ...result.slides.slice(2)] })
    const noImage = new Request<unknown, IncomingRequestCfProperties>(`${origin}${api}/learning/authoring${path}`, {
      method: 'POST', headers: { Origin: origin, Cookie: staff.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const error = await json(await app.fetch(noImage, { ...env, AI_CAPABILITIES: '{}' }, createExecutionContext()), 502)
    expect(error.issues).toEqual(expect.arrayContaining([expect.stringContaining('slides.1.narration: The narration is shorter')]))
    expect(systemPrompt(modelProvider.lastChat().body)).toContain('Illustration generation is unavailable')
    expect(imageProvider.prompts).toHaveLength(0)
    scriptDraft(result)
    modelProvider.duringNextInference(() => sql('UPDATE study_materials SET publication = NULL, published_revision = NULL WHERE id = ?', materialId))
    expect(await json(await staffAuthor(path, 'POST', body), 409)).toEqual({ error: 'learning_sources_changed' })
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.revision).toBe(revision)
  })

  it('publishes an own lecture when its owner with tutor access drafts its first deck', async () => {
    const fixture = await learningFixture()
    const creator = await signedIn('own-drafter', { permissions: ['learning.view', 'learning.create'] })
    await fixture.admit(creator)
    const own = newId(), moduleId = newId(), lectureId = newId()
    const mine = (path: string, method: string, body: unknown) => author(creator.cookie, path, method, body)
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { ...fixture.learningInput, owned: true }), 200)
    await expectStatus(mine(`/modules/${moduleId}`, 'PUT', { ...fixture.moduleInput, learningId: own }), 200)
    await expectStatus(mine(`/lectures/${lectureId}`, 'PUT', { ...fixture.lectureInput, learningId: own, moduleId }), 200)
    const draft = () => mine(`/lectures/${lectureId}/draft`, 'POST', { revision: 0, instructions: '' })
    await expectStatus(draft(), 404)
    await grant(creator.id, 'learning.explain')
    scriptDraft(labelledDeck())
    const { lecture } = await json(await draft())
    const published = await json(await call(`${api}/learning/learnings/${own}/lectures/${lectureId}`, { cookie: creator.cookie }))
    expect((published.lecture.deck as LectureDeck).slides).toHaveLength(4)
    expect(published.lecture.deck).toEqual(lecture.deck)
  })
})
