import { env } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { narrationLimits, newId, recordingLimits, type LectureDeck } from '@testready/shared'
import app from '../src/app'
import { removeUnusedRecordings } from '../src/learning/lecture-recording'
import { api, call, expectStatus, json, origin, streamStatus } from './helpers/api'
import { simpleDeck, spoken } from './helpers/decks'
import { fishAudioDouble, spokenAudio } from './helpers/fish-audio'
import { count, grant, signedIn, sql } from './helpers/fixtures'
import { author, learningFixture, type LearningFixture } from './helpers/learning'
import { seedModelProfile } from './helpers/ai'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const clip = expect.stringMatching(/^[0-9a-f]{64}$/)
const spokenTexts = () => fishAudioDouble.calls.map(entry => (entry.body as { text: string }).text)

/**
 * `text` made a beat no other test's lecture says: lectures share the clip of an identical beat, and every test in the file
 * shares its database and bucket.
 */
const ownBeat = (text = spoken) => `${text} Note ${newId().slice(-12)}.`

/** `deck` with every beat saying `beat`. */
function saying(deck: LectureDeck, beat: string): LectureDeck {
  deck.slides.forEach(slide => { slide.narration = slide.narration.map(entry => ({ ...entry, say: beat })) })
  return deck
}

/** The fixture's deck saying `first`, with `second` as a second beat on its second slide: two distinct beats in all. */
function twoBeatDeck(first: string, second: string): LectureDeck {
  const deck = saying(simpleDeck(), first)
  deck.slides[1]!.narration = [{ say: first, focus: 'title' }, { say: second, focus: 'point:0' }]
  return deck
}

/** Two beats of this test's own: the fixture's beat and a short second one. */
const ownBeats = () => [ownBeat(), ownBeat('Then compare the two quantities.')] as const

/** Sends an authoring request to the application Worker of a deployment without a speech provider. */
function withoutSpeech(cookie: string, path: string, method: string, body?: unknown) {
  return app.fetch(new Request(`${origin}${api}/learning/authoring${path}`, {
    method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }), { ...env, AI_CAPABILITIES: '{}' }, createExecutionContext())
}

/** The object key each clip the lecture claims is stored under. */
async function objectsOf(lectureId: string) {
  const { results } = await env.DB.prepare('SELECT clip, object_key AS key FROM lecture_narration WHERE lecture_id = ?')
    .bind(lectureId).all<{ clip: string; key: string }>()
  return new Map(results.map(row => [row.clip, row.key]))
}

/** Runs the daily cleanup of LECTURE_RECORDINGS once every object stored so far is past its claim window. */
async function sweepLater() {
  vi.setSystemTime(Date.now() + recordingLimits.claimMs + 1000)
  try {
    await removeUnusedRecordings(env)
  } finally {
    vi.useRealTimers()
  }
}

async function publishParents({ learningId, moduleId, author: staffAuthor }: LearningFixture) {
  await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
}

describe('prepared lecture narration', () => {
  it('synthesizes each distinct beat once, in the content language and voice, and maps each slide to its clips', async () => {
    const { lectureId, revision, author: staffAuthor } = await learningFixture()
    const path = `/lectures/${lectureId}`
    const [beat, nextBeat] = ownBeats()
    const deck = twoBeatDeck(beat, nextBeat)
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision, deck }), 200)
    expect((await json(await staffAuthor(path))).lecture.narration).toBeNull()

    const prepared = await json(await staffAuthor(`${path}/narration`, 'POST'))
    expect(prepared).toEqual({ revision: revision + 1, narration: Object.fromEntries(deck.slides.map((slide, index) =>
      [slide.id, index === 1 ? [clip, clip] : [clip]])) })
    const [first, second] = prepared.narration[deck.slides[1]!.id]
    expect(first).not.toBe(second)
    expect(new Set(Object.values(prepared.narration as Record<string, string[]>).map(clips => clips[0]))).toEqual(new Set([first]))
    expect(fishAudioDouble.calls).toEqual([beat, nextBeat].map(text => expect.objectContaining({
      path: 'tts', body: { text, format: 'mp3', reference_id: 'test-voice', language: 'en' },
    })))
    expect((await json(await staffAuthor(path))).lecture.narration).toEqual(prepared.narration)

    // Preparing again synthesizes nothing.
    expect(await json(await staffAuthor(`${path}/narration`, 'POST'))).toEqual(prepared)
    expect(fishAudioDouble.calls).toHaveLength(2)

    // An edited beat leaves its slide without narration until it is prepared, and only that beat is synthesized.
    const edited = structuredClone(deck)
    edited.slides[2]!.narration = [{ say: `${beat} Then write the answer with its unit.`, focus: null }]
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision: revision + 1, deck: edited }), 200)
    const { narration: partial } = (await json(await staffAuthor(path))).lecture
    expect(Object.keys(partial)).toEqual([0, 1, 3].map(index => deck.slides[index]!.id))
    const again = await json(await staffAuthor(`${path}/narration`, 'POST'))
    expect(spokenTexts().slice(2)).toEqual([edited.slides[2]!.narration[0]!.say])
    expect(again.narration).toEqual({ ...prepared.narration, [edited.slides[2]!.id]: [clip] })
    expect(again.narration[edited.slides[2]!.id][0]).not.toBe(first)
  })

  it('reuses only clips a lecture claims, and stores again a clip whose object no claim keeps', async () => {
    const { lectureId, revision, lectureInput, author: staffAuthor } = await learningFixture()
    const [beat, nextBeat] = ownBeats()
    const deck = twoBeatDeck(beat, nextBeat)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision, deck }), 200)
    const prepared = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    expect(fishAudioDouble.calls).toHaveLength(2)

    // Another lecture that says the same beats claims the clips its sibling keeps, without synthesizing them.
    const sibling = newId()
    await expectStatus(staffAuthor(`/lectures/${sibling}`, 'PUT', lectureInput), 200)
    await expectStatus(staffAuthor(`/lectures/${sibling}/deck`, 'PUT', { revision: 0, deck }), 200)
    expect((await json(await staffAuthor(`/lectures/${sibling}/narration`, 'POST'))).narration).toEqual(prepared.narration)
    expect(fishAudioDouble.calls).toHaveLength(2)

    // The sibling's claims name the very objects its sibling stored.
    const [first, second] = prepared.narration[deck.slides[1]!.id] as string[]
    const keys = await objectsOf(lectureId)
    expect(await objectsOf(sibling)).toEqual(keys)

    // Once no lecture claims them, the objects still in the bucket may be swept at any moment, so they are made again,
    // under new keys: the sweep can never delete what a new claim names.
    await sql('DELETE FROM lecture_narration WHERE lecture_id IN (?, ?)', lectureId, sibling)
    expect(await env.LECTURE_RECORDINGS.head(keys.get(first)!)).not.toBeNull()
    const again = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    expect(again.narration).toEqual(prepared.narration)
    expect(spokenTexts().slice(2).sort()).toEqual([beat, nextBeat].sort())
    const remade = await objectsOf(lectureId)
    expect([...remade.keys()].sort()).toEqual([first, second].sort())
    for (const [clip, key] of remade) expect(key).not.toBe(keys.get(clip))
    await sweepLater()
    expect(await env.LECTURE_RECORDINGS.head(keys.get(first)!)).toBeNull()
    expect(new Uint8Array(await (await env.LECTURE_RECORDINGS.get(remade.get(first)!))!.arrayBuffer())).toEqual(spokenAudio)
  })

  it('needs an author who may synthesize, and a speech provider', async () => {
    const { staff, reader, lectureId } = await learningFixture()
    const path = `/lectures/${lectureId}/narration`
    const viewer = await signedIn('content-viewer', { role: 'manager', management: ['content.read'] })
    expect(await json(await author(viewer.cookie, path, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    expect(await json(await author(reader.cookie, path, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    expect(await json(await author(staff.cookie, `/lectures/${newId()}/narration`, 'POST'), 404)).toEqual({ error: 'not_found' })
    expect(await json(await withoutSpeech(staff.cookie, path, 'POST'), 503)).toEqual({ error: 'ai_unavailable' })
    expect(fishAudioDouble.calls).toEqual([])
  })

  it('lets the owner of a learning narrate it with read-aloud granted, and plays it to them', async () => {
    const { practice, readers } = await learningFixture()
    const creator = await signedIn('creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const mine = (path: string, method?: string, body?: unknown) => author(creator.cookie, path, method, body)
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, title: 'Ratios', objectives: '', references: [], links: [],
      practice: null, revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}/deck`, 'PUT', { revision: 0, deck: simpleDeck() }), 200)
    expect((await json(await mine(`/learnings/${own}`))).workspace.can).toMatchObject({ edit: true, narrate: false })
    expect(await json(await mine(`/lectures/${lecture}/narration`, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    await grant(creator.id, 'speech.use')
    expect((await json(await mine(`/learnings/${own}`))).workspace.can.narrate).toBe(true)
    const { narration } = await json(await mine(`/lectures/${lecture}/narration`, 'POST'))
    expect(Object.keys(narration)).toHaveLength(4)
    const learned = (await json(await call(`${api}/learning/learnings/${own}/lectures/${lecture}`, { cookie: creator.cookie }))).lecture
    expect(learned.narration).toEqual(narration)
    expect(await count("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'lecture.narration_prepared' AND target_id = ?", lecture)).toBe(0)
  })

  it('prepares the clips a lecture lacks when it is published, and serves them to its authors and readers', async () => {
    const fixture = await learningFixture()
    const { staff, reader, peer, lectureId, lecturePath, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    const [beat, nextBeat] = ownBeats()
    // Every slide of the deck says the same beat.
    const deck = saying(fixture.deck, beat)
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision: fixture.revision, deck }), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    expect(spokenTexts()).toEqual([beat])
    const { lecture } = await json(await call(lecturePath, { cookie: reader.cookie }))
    const [[shared]] = Object.values(lecture.narration as Record<string, string[]>)
    expect(lecture.narration).toEqual(Object.fromEntries(deck.slides.map(slide => [slide.id, [shared]])))

    const clips = `${api}/learning/authoring${path}/narration`
    const played = await call(`${clips}/${shared}`, { cookie: reader.cookie })
    expect(played.status).toBe(200)
    expect(played.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(played.headers.get('Cache-Control')).toBe(`private, max-age=${narrationLimits.browserCacheSeconds}, immutable`)
    expect(new Uint8Array(await played.arrayBuffer())).toEqual(spokenAudio)
    expect(await streamStatus(call(`${clips}/${shared}`, { cookie: staff.cookie }))).toBe(200)
    expect(await streamStatus(call(`${clips}/${shared}`, { cookie: peer.cookie }))).toBe(404)
    expect(await streamStatus(call(`${clips}/${'0'.repeat(64)}`, { cookie: staff.cookie }))).toBe(404)
    expect(await streamStatus(call(`${clips}/not-a-clip`, { cookie: staff.cookie }))).toBe(400)

    // A clip of the draft only plays for authors until the lecture is published again.
    const edited = twoBeatDeck(beat, nextBeat)
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision, deck: edited }), 200)
    const prepared = await json(await staffAuthor(`${path}/narration`, 'POST'))
    const added = prepared.narration[edited.slides[1]!.id][1]
    expect(await streamStatus(call(`${clips}/${added}`, { cookie: staff.cookie }))).toBe(200)
    expect(await streamStatus(call(`${clips}/${added}`, { cookie: reader.cookie }))).toBe(404)
    expect(await streamStatus(call(`${clips}/${shared}`, { cookie: reader.cookie }))).toBe(200)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)
    expect(spokenTexts()).toHaveLength(2)
    expect(await streamStatus(call(`${clips}/${added}`, { cookie: reader.cookie }))).toBe(200)
  })

  it('publishes without narration when the site has no speech provider', async () => {
    const fixture = await learningFixture()
    const { staff, reader, lectureId, revision, lecturePath } = fixture
    await publishParents(fixture)
    await expectStatus(withoutSpeech(staff.cookie, `/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision }), 200)
    expect(fishAudioDouble.calls).toEqual([])
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.narration).toBeNull()
  })

  it('synthesizes nothing for a lecture that publishing would refuse', async () => {
    const fixture = await learningFixture()
    const { lectureId, revision, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    await publishParents(fixture)
    // A recording without a transcript keeps the lecture from being published.
    const recording = { id: newId(), contentType: 'video/mp4', durationMs: 3000, cues: [] }
    await sql("UPDATE learning_lectures SET draft = json_set(draft, '$.media', json(?)) WHERE id = ?", JSON.stringify(recording), lectureId)
    expect(await json(await staffAuthor(path, 'PATCH', { action: 'publish', revision }), 409)).toEqual({ error: 'learning_sources_changed' })
    expect(fishAudioDouble.calls).toEqual([])
    expect(await objectsOf(lectureId)).toEqual(new Map())
  })

  it('leaves the lecture unpublished when the speech provider fails', async () => {
    const fixture = await learningFixture()
    const { reader, lectureId, lecturePath, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision: fixture.revision, deck: saying(fixture.deck, ownBeat()) }), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    fishAudioDouble.available = false
    expect(await json(await staffAuthor(path, 'PATCH', { action: 'publish', revision }), 502)).toEqual({ error: 'narration_failed' })
    expect((await json(await staffAuthor(path))).lecture).toMatchObject({ publishedRevision: null, narration: null })
    expect(await streamStatus(call(lecturePath, { cookie: reader.cookie }))).toBe(404)
    fishAudioDouble.available = true
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.narration).not.toBeNull()
  })

  it('sweeps clips once no lecture says their beat', async () => {
    const fixture = await learningFixture()
    const { lectureId, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    const beat = ownBeat()
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision: fixture.revision, deck: saying(fixture.deck, beat) }), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    const first = (await json(await staffAuthor(path))).lecture.narration
    const original = Object.values(first as Record<string, string[]>)[0]![0]!
    const edited = simpleDeck()
    edited.slides.forEach(slide => { slide.narration = [{ say: `${beat} Say it once more.`, focus: null }] })
    await expectStatus(staffAuthor(`${path}/deck`, 'PUT', { revision, deck: edited }), 200)
    const replacement = Object.values((await json(await staffAuthor(`${path}/narration`, 'POST'))).narration as Record<string, string[]>)[0]![0]!
    const keys = await objectsOf(lectureId)
    const stray = `narration/${newId()}`
    await env.LECTURE_RECORDINGS.put(stray, spokenAudio)
    const stored = (key: string) => env.LECTURE_RECORDINGS.head(key)
    // The publication still says the original beat.
    await sweepLater()
    expect(await stored(keys.get(original)!)).not.toBeNull()
    expect(await stored(keys.get(replacement)!)).not.toBeNull()
    expect(await stored(stray)).toBeNull()
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)
    await sweepLater()
    expect(await stored(keys.get(original)!)).toBeNull()
    expect(await stored(keys.get(replacement)!)).not.toBeNull()
    expect(await objectsOf(lectureId)).toEqual(new Map([[replacement, keys.get(replacement)]]))
  })
})
