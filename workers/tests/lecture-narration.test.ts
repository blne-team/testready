import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { narrationLimits, newId, storedFileLimits, type LessonDocument, type LessonNarration } from '@testready/shared'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { api, call, expectStatus, json, streamStatus } from './helpers/api'
import { sampleLesson, spoken, firstPage, lessonSave } from './helpers/lessons'
import { evenTimes, fishAudioDouble, spokenAudio } from './helpers/fish-audio'
import { count, grant, signedIn, sql } from './helpers/fixtures'
import { author, draftLecture, learningFixture, lectureFixture, wholeLecture, type LectureFixture } from './helpers/learning'
import { seedModelProfile, withoutCapability } from './helpers/ai'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const clip = expect.stringMatching(/^[0-9a-f]{64}$/)
/** A step's narration said in one clip. */
const oneClip = { clips: [clip] }
const spokenTexts = () => fishAudioDouble.calls.map(entry => (entry.body as { text: string }).text)

/**
 * `text` made narration no other test's lecture says: lectures share the clip of identical narration, and every test in
 * the file shares its database and bucket.
 */
const ownText = (text: string = spoken[0]) => `${text} Note ${newId().slice(-12)}.`

/** The sample lesson whose narrated steps say `first` and `second`; its step that asks a choice is silent. */
function saying(first: string, second = first): LessonDocument {
  const lesson = sampleLesson()
  firstPage(lesson).steps[0]!.say = first
  firstPage(lesson).steps[1]!.say = second
  return lesson
}

/** A lesson of two hundred narrated steps takes some twenty rounds of requests, each with its speech requests. */
const roundsTestMs = 120_000

/** Two narrations of this test's own. */
const ownTexts = () => [ownText(), ownText('Then compare the two quantities.')] as const

/** Sends an authoring request to a site that does not offer speech. */
function withoutSpeech(cookie: string, path: string, method: string, body?: unknown) {
  return withoutCapability('speech', () => call(`${api}/learning/authoring${path}`, { cookie, method, body }))
}

/** The clips the lecture claims, each stored under its own name. */
async function claimsOf(lectureId: string) {
  const { results } = await env.DB.prepare('SELECT clip FROM lecture_narration WHERE lecture_id = ? ORDER BY clip')
    .bind(lectureId).all<{ clip: string }>()
  return results.map(row => row.clip)
}

/** Runs the daily sweep of stored files once every object stored so far is past its claim window. */
async function sweepLater() {
  vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1000)
  try {
    await removeUnusedFiles(env)
  } finally {
    vi.useRealTimers()
  }
}

async function publishParents({ learningId, moduleId, author: staffAuthor }: LectureFixture) {
  await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
}

/** Prepares the lecture's narration in rounds until none remains, as the editor does; answers the last round. */
async function prepareAll(staffAuthor: LectureFixture['author'], lectureId: string) {
  for (;;) {
    const prepared = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    if (!prepared.remaining) return prepared
  }
}

describe('prepared lecture narration', () => {
  it('synthesizes each distinct step once, in the lesson\'s language and the voice, and maps each step to its clip', async () => {
    const { lectureId, revision, author: staffAuthor } = await lectureFixture()
    const path = `/lectures/${lectureId}`
    const [first, second] = ownTexts()
    const lesson = { ...saying(first, second), lang: 'es' }
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    expect((await draftLecture(staffAuthor, lectureId)).narration).toBeNull()

    const prepared = await json(await staffAuthor(`${path}/narration`, 'POST'))
    // The silent step that asks a choice has no clip.
    expect(prepared).toEqual({ revision: revision + 1, narration: { s1: oneClip, s2: oneClip }, remaining: 0 })
    expect(prepared.narration.s1).not.toEqual(prepared.narration.s2)
    expect(fishAudioDouble.calls).toEqual([first, second].map(text => expect.objectContaining({
      path: 'tts/stream/with-timestamp', body: { text, format: 'mp3', mp3_bitrate: 64, reference_id: 'test-voice', language: 'es' },
    })))
    expect((await draftLecture(staffAuthor, lectureId)).narration).toEqual(prepared.narration)

    // Preparing again synthesizes nothing.
    expect(await json(await staffAuthor(`${path}/narration`, 'POST'))).toEqual(prepared)
    expect(fishAudioDouble.calls).toHaveLength(2)

    // An edited step has no narration until it is prepared, and only its text is synthesized.
    const edited = structuredClone(lesson)
    firstPage(edited).steps[1]!.say = `${first} Then write the answer with its unit.`
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(revision + 1, edited)), 200)
    expect((await draftLecture(staffAuthor, lectureId)).narration).toEqual({ s1: prepared.narration.s1 })
    const again = await json(await staffAuthor(`${path}/narration`, 'POST'))
    expect(spokenTexts().slice(2)).toEqual([firstPage(edited).steps[1]!.say])
    expect(again.narration).toEqual({ s1: prepared.narration.s1, s2: oneClip })
    expect(again.narration.s2).not.toEqual(prepared.narration.s2)
  })

  it('synthesizes steps that say the same once, and voices the same text in another language as its own clip', async () => {
    const { lectureId, revision, lectureInput, author: staffAuthor } = await lectureFixture()
    const text = ownText()
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const { narration } = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    expect(narration.s1).toEqual(narration.s2)
    expect(spokenTexts()).toEqual([text])

    const french = newId()
    await expectStatus(staffAuthor(`/lectures/${french}`, 'PUT', lectureInput), 200)
    await expectStatus(staffAuthor(`/lectures/${french}/lesson`, 'PUT', lessonSave(0, { ...saying(text), lang: 'fr' })), 200)
    const other = (await json(await staffAuthor(`/lectures/${french}/narration`, 'POST'))).narration
    expect(other.s1).not.toEqual(narration.s1)
    expect(fishAudioDouble.calls.map(call => (call.body as { language: string }).language)).toEqual(['en', 'fr'])
  })

  it('voices a lesson in the voice and at the pace the site sets for its language', async () => {
    const { lectureId, revision, author: staffAuthor } = await lectureFixture()
    const text = ownText('先算占用面积，再算允许面积。')
    await sql("INSERT INTO ai_speech_voices (language, voice, speed) VALUES ('zh', 'mandarin-voice', 1.1)")
    try {
      await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, { ...saying(text), lang: 'zh-Hans' })), 200)
      await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
      expect(fishAudioDouble.calls).toEqual([expect.objectContaining({
        body: { text, format: 'mp3', mp3_bitrate: 64, reference_id: 'mandarin-voice', language: 'zh-Hans', prosody: { speed: 1.1 } },
      })])
    } finally {
      await sql('DELETE FROM ai_speech_voices')
    }
  })

  it('claims the clips another lecture keeps without synthesizing them, also once that lecture is deleted', async () => {
    const { lectureId, revision, lectureInput, author: staffAuthor } = await lectureFixture()
    const [first, second] = ownTexts()
    const lesson = saying(first, second)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    const prepared = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    expect(fishAudioDouble.calls).toHaveLength(2)
    // Each clip is stored under its own name, the hash of what decides its audio.
    const clips = Object.values(prepared.narration as LessonNarration).flatMap(step => step.clips).sort()
    expect(await claimsOf(lectureId)).toEqual(clips)
    for (const clip of clips) expect(new Uint8Array(await (await env.FILES.get(clip))!.arrayBuffer())).toEqual(spokenAudio)

    // Another lecture that says the same claims the clips its sibling keeps, without synthesizing them.
    const sibling = newId()
    await expectStatus(staffAuthor(`/lectures/${sibling}`, 'PUT', lectureInput), 200)
    await expectStatus(staffAuthor(`/lectures/${sibling}/lesson`, 'PUT', lessonSave(0, lesson)), 200)
    expect((await json(await staffAuthor(`/lectures/${sibling}/narration`, 'POST'))).narration).toEqual(prepared.narration)
    expect(fishAudioDouble.calls).toHaveLength(2)
    expect(await claimsOf(sibling)).toEqual(clips)

    // A deleted lecture's claims stay until the sweep judges them, so a lecture saying the same text meanwhile claims the
    // clips they keep; the sweep then drops the deleted lectures' claims and keeps the clips the new lecture says.
    for (const id of [lectureId, sibling]) await expectStatus(staffAuthor(`/lectures/${id}`, 'DELETE'), 204)
    const again = newId()
    await expectStatus(staffAuthor(`/lectures/${again}`, 'PUT', lectureInput), 200)
    await expectStatus(staffAuthor(`/lectures/${again}/lesson`, 'PUT', lessonSave(0, lesson)), 200)
    expect((await json(await staffAuthor(`/lectures/${again}/narration`, 'POST'))).narration).toEqual(prepared.narration)
    expect(fishAudioDouble.calls).toHaveLength(2)
    await sweepLater()
    expect([await claimsOf(lectureId), await claimsOf(sibling), await claimsOf(again)]).toEqual([[], [], clips])
    for (const clip of clips) expect(await env.FILES.head(clip)).not.toBeNull()
  })

  it('keeps a clip already stored under its name instead of synthesizing or storing it again', async () => {
    const { lectureId, revision, author: staffAuthor } = await lectureFixture()
    const text = ownText()
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const prepared = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    const [clip] = prepared.narration.s1.clips as [string]
    expect(spokenTexts()).toEqual([text])

    // A clip stored but not claimed, as by a preparation that stopped before its batch, is claimed as it is.
    await sql('DELETE FROM stored_files WHERE key = ?', clip)
    expect(await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))).toEqual(prepared)
    expect(spokenTexts()).toEqual([text])
    expect(await claimsOf(lectureId)).toEqual([clip])
  })

  it('keeps the take a concurrent preparation stored first, as speech differs from one synthesis to the next', async () => {
    const { lectureId, revision, author: staffAuthor } = await lectureFixture()
    const text = ownText()
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const prepared = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
    const [clip] = prepared.narration.s1.clips as [string]
    // The clip is gone, and another preparation stores its own take under its name while this one synthesizes.
    await sql('DELETE FROM lecture_narration WHERE clip = ?', clip)
    await sql('DELETE FROM stored_files WHERE key = ?', clip)
    await env.FILES.delete(clip)
    const other = new TextEncoder().encode('another take of the same narration')
    fishAudioDouble.duringNextRequest(() => env.FILES.put(clip, other))
    expect(await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))).toEqual(prepared)
    expect(spokenTexts()).toEqual([text, text])
    expect(new Uint8Array(await (await env.FILES.get(clip))!.arrayBuffer())).toEqual(other)
    expect(await claimsOf(lectureId)).toEqual([clip])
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
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, title: 'Ratios', objectives: '', references: [],
      practice: null, revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    expect((await json(await mine(`/learnings/${own}`))).workspace.can).toMatchObject({ edit: true, narrate: false })
    expect(await json(await mine(`/lectures/${lecture}/narration`, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    await grant(creator.id, 'speech.use')
    expect((await json(await mine(`/learnings/${own}`))).workspace.can.narrate).toBe(true)
    const { narration } = await json(await mine(`/lectures/${lecture}/narration`, 'POST'))
    expect(Object.keys(narration)).toEqual(['s1', 's2'])
    expect((await wholeLecture(`${api}/learning/learnings/${own}/lectures/${lecture}`, creator.cookie)).narration).toEqual(narration)
    expect(await count("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'lecture.narration_prepared' AND target_id = ?", lecture)).toBe(0)
  })

  it('publishes a lecture once every clip is prepared, and serves them to its authors and readers', async () => {
    const fixture = await learningFixture()
    const { staff, reader, peer, lectureId, lecturePath, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    const [first, second] = ownTexts()
    // Both narrated steps say the same.
    const lesson = saying(first)
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(fixture.revision, lesson)), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    // Publishing synthesizes nothing: it waits for the narration.
    expect(await json(await staffAuthor(path, 'PATCH', { action: 'publish', revision }), 409)).toEqual({ error: 'narration_incomplete', remaining: 1 })
    expect(fishAudioDouble.calls).toEqual([])
    await prepareAll(staffAuthor, lectureId)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    expect(spokenTexts()).toEqual([first])
    const { narration } = await wholeLecture(lecturePath, reader.cookie)
    const [shared] = narration!.s1!.clips
    expect(narration).toEqual({ s1: { clips: [shared] }, s2: { clips: [shared] } })

    const clips = `${api}/learning/authoring${path}/narration`
    const played = await call(`${clips}/${shared}`, { cookie: reader.cookie })
    expect(played.status).toBe(200)
    expect(played.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(played.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect(new Uint8Array(await played.arrayBuffer())).toEqual(spokenAudio)
    expect(await streamStatus(call(`${clips}/${shared}`, { cookie: staff.cookie }))).toBe(200)
    expect(await streamStatus(call(`${clips}/${shared}`, { cookie: peer.cookie }))).toBe(404)
    expect(await streamStatus(call(`${clips}/${'0'.repeat(64)}`, { cookie: staff.cookie }))).toBe(404)
    expect(await streamStatus(call(`${clips}/not-a-clip`, { cookie: staff.cookie }))).toBe(400)

    // A clip of the draft only plays for authors until the lecture is published again.
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(revision, saying(first, second))), 200)
    const [added] = (await json(await staffAuthor(`${path}/narration`, 'POST'))).narration.s2.clips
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
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lesson.narration).toBeNull()
  })

  it('prepares a lesson of two hundred narrated steps in rounds, then publishes it', async () => {
    const fixture = await lectureFixture()
    const { lectureId, revision, author: staffAuthor } = fixture
    const note = newId().slice(-12)
    const steps = Array.from({ length: 200 }, (_, index) => ({ id: `n${index}`, say: `Step ${index + 1} of lesson ${note}.`, ops: [] }))
    const lesson: LessonDocument = { ...sampleLesson(), pages: [{ ...firstPage(sampleLesson()), steps: [...firstPage(sampleLesson()).steps, ...steps] }] }
    lesson.pages[0]!.steps = lesson.pages[0]!.steps.map(step => step.id === 's1' || step.id === 's2' ? { ...step, say: `${step.say} ${note}` } : step)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    await publishParents(fixture)
    const total = 202
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: revision + 1 }), 409))
      .toEqual({ error: 'narration_incomplete', remaining: total })
    // Each round synthesizes what one request may, and says how many remain.
    let remaining = total
    while (remaining) {
      const before = fishAudioDouble.calls.length
      const round = await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))
      expect(fishAudioDouble.calls.length - before).toBe(Math.min(remaining, narrationLimits.clipsPerRequest))
      expect(round.remaining).toBe(Math.max(0, remaining - narrationLimits.clipsPerRequest))
      remaining = round.remaining
    }
    expect(fishAudioDouble.calls).toHaveLength(total)
    expect(await claimsOf(lectureId)).toHaveLength(total)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)
  }, roundsTestMs)

  it('says a long narration in clips split between sentences, each within a clip, a round saying at most what one request may', async () => {
    const { lectureId, revision, author: staffAuthor } = await lectureFixture()
    const note = newId().slice(-12)
    const sentences = Array.from({ length: 160 }, (_, index) => `Sentence ${index + 1} of narration ${note} explains one more detail of the method.`)
    const long = sentences.join(' ')
    expect(long.length).toBeGreaterThan(2 * narrationLimits.clipChars)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, saying(long, ownText()))), 200)
    const { narration } = await prepareAll(staffAuthor, lectureId)
    const said = spokenTexts().slice(0, narration.s1.clips.length)
    expect(narration.s1.clips.length).toBeGreaterThanOrEqual(3)
    expect(said.every(text => text.length <= narrationLimits.clipChars && /\.$/.test(text))).toBe(true)
    expect(said.join(' ')).toBe(long)
    expect(new Set(narration.s1.clips).size).toBe(narration.s1.clips.length)
  })

  it('publishes a lecture only with a lesson', async () => {
    const fixture = await lectureFixture()
    const { lectureInput, author: staffAuthor } = fixture
    await publishParents(fixture)
    const bare = newId()
    await expectStatus(staffAuthor(`/lectures/${bare}`, 'PUT', lectureInput), 200)
    expect(await json(await staffAuthor(`/lectures/${bare}`, 'PATCH', { action: 'publish', revision: 0 }), 409)).toEqual({ error: 'learning_sources_changed' })
    expect(fishAudioDouble.calls).toEqual([])
  })

  it('leaves the lecture unpublished while the speech provider fails', async () => {
    const fixture = await learningFixture()
    const { reader, lectureId, lecturePath, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(fixture.revision, saying(ownText()))), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    fishAudioDouble.available = false
    expect(await json(await staffAuthor(`${path}/narration`, 'POST'), 502)).toEqual({ error: 'narration_failed' })
    expect(await json(await staffAuthor(path, 'PATCH', { action: 'publish', revision }), 409)).toEqual({ error: 'narration_incomplete', remaining: 1 })
    expect(await draftLecture(staffAuthor, lectureId)).toMatchObject({ publishedRevision: null, narration: null })
    expect(await streamStatus(call(lecturePath, { cookie: reader.cookie }))).toBe(404)
    fishAudioDouble.available = true
    await prepareAll(staffAuthor, lectureId)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lesson.narration).not.toBeNull()
  })

  it('sweeps clips once no lecture says their text', async () => {
    const fixture = await lectureFixture()
    const { lectureId, author: staffAuthor } = fixture
    const path = `/lectures/${lectureId}`
    const text = ownText()
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(fixture.revision, saying(text))), 200)
    const revision = fixture.revision + 1
    await publishParents(fixture)
    await prepareAll(staffAuthor, lectureId)
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    const [original] = (await draftLecture(staffAuthor, lectureId)).narration!.s1!.clips
    // A clip is used while a step's narration holds its text, so the new narration says something else.
    await expectStatus(staffAuthor(`${path}/lesson`, 'PUT', lessonSave(revision, saying(ownText('Say it another way.')))), 200)
    const [replacement] = (await json(await staffAuthor(`${path}/narration`, 'POST'))).narration.s1.clips as string[]
    const stray = (newId() + newId()).replaceAll('-', '')
    await env.FILES.put(stray, spokenAudio)
    const stored = (key: string) => env.FILES.head(key)
    // The publication still says the original text.
    await sweepLater()
    expect(await stored(original)).not.toBeNull()
    expect(await stored(replacement)).not.toBeNull()
    expect(await stored(stray)).toBeNull()
    await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)
    await sweepLater()
    expect(await stored(original)).toBeNull()
    expect(await stored(replacement)).not.toBeNull()
    expect(await claimsOf(lectureId)).toEqual([replacement])
  })
})

/** A word of letters no other test says, for narration written as it is spoken. */
const ownWord = () => newId().slice(-12).replace(/[0-9]/g, digit => 'ghijklmnop'[Number(digit)]!)

/** The sample lesson whose second step shows its label as it says "current flows", in language `lang`. */
function timedLesson(say: string, lang = 'en'): LessonDocument {
  const lesson = saying(`Look at ${ownWord()}.`, say)
  firstPage(lesson).steps[1]!.ops = [{ op: 'add', id: 'primary', at: { said: 'current flows' } }]
  return { ...lesson, lang }
}

/** The word times kept in D1 for `clip`, or null. */
const timesOf = (clip: string) => env.DB.prepare('SELECT words FROM narration_times WHERE clip = ?').bind(clip).first<string>('words')

describe('a step timed by what its narration says', () => {
  /** A lecture whose second step says `say`, with its narration prepared. */
  async function timedLecture(say: string, lang?: string) {
    const fixture = await learningFixture()
    const { lectureId, author: staffAuthor } = fixture
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(fixture.revision, timedLesson(say, lang))), 200)
    return { ...fixture, prepared: await prepareAll(staffAuthor, lectureId) as { narration: LessonNarration } }
  }

  it('is given to its authors and its learners with when each phrase it names is said, and not every word', async () => {
    const fixture = await timedLecture(`Close it and current flows through ${ownWord()}.`)
    const { lectureId, lecturePath, reader, author: staffAuthor, prepared: { narration } } = fixture
    // The double says one of the seven words a second, each in half of it.
    const phrases = [{ said: 'current flows', nth: 1, start: 3 / 7, end: 4.5 / 7 }]
    expect(narration.s2).toEqual({ clips: [clip], phrases })
    expect(narration.s1).toEqual(oneClip)
    expect((await draftLecture(staffAuthor, lectureId)).narration).toEqual(narration)
    await publishParents(fixture)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: fixture.revision + 1 }), 200)
    expect((await wholeLecture(lecturePath, reader.cookie)).narration).toEqual(narration)
  })

  it('keeps the times of the take that is stored, whichever preparation made it', async () => {
    const say = `Close it and current flows through ${ownWord()}.`
    const { lectureId, author: staffAuthor, prepared } = await timedLecture(say)
    const [timed] = prepared.narration.s2!.clips as [string]
    const [take, words] = [await env.FILES.get(timed), await timesOf(timed)]
    const [audio, metadata] = [await take!.arrayBuffer(), take!.customMetadata!]
    expect(metadata).toEqual({ words })
    await sql('DELETE FROM lecture_narration WHERE clip = ?', timed)
    await sql('DELETE FROM stored_files WHERE key = ?', timed)
    expect(await timesOf(timed)).toBeNull()
    await env.FILES.delete(timed)
    // This preparation's own take is slower; another stores the first take while it is synthesized.
    fishAudioDouble.times = text => evenTimes(text).map(word => ({ ...word, start: word.start * 2, end: word.end * 2 }))
    fishAudioDouble.duringNextRequest(() => env.FILES.put(timed, audio, { customMetadata: metadata }))
    expect(await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))).toEqual(prepared)
    expect(await timesOf(timed)).toBe(words)
  })

  it('has no times when the provider\'s cannot be trusted', async () => {
    fishAudioDouble.times = text => evenTimes(text).map(word => ({ ...word, start: 0, end: 0.5 }))
    const untrusted = (await timedLecture(`Close it and current flows through ${ownWord()}.`)).prepared.narration.s2!
    expect(untrusted).toEqual(oneClip)
    expect(await timesOf(untrusted.clips[0]!)).toBeNull()
  })

  it('has no times in a language the provider does not time', async () => {
    const { narration } = (await timedLecture(`Close it and current flows through ${ownWord()}.`, 'ar')).prepared
    expect(narration.s2).toEqual(oneClip)
    expect(new Set(fishAudioDouble.calls.map(call => call.path))).toEqual(new Set(['tts']))
  })

  it('loses its times with its clip', async () => {
    const { lectureId, revision, author: staffAuthor, prepared } = await timedLecture(`Close it and current flows through ${ownWord()}.`)
    const [timed] = prepared.narration.s2!.clips as [string]
    expect(await timesOf(timed)).not.toBeNull()
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 1, saying(ownText()))), 200)
    await sweepLater()
    expect(await env.FILES.head(timed)).toBeNull()
    expect(await timesOf(timed)).toBeNull()
  })
})
