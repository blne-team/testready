import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { narrationLimits, newId, storedFileLimits, type LessonDocument, type LessonNarration } from '@testready/shared'
import { removeUnusedFiles } from '../src/learning/storage/stored-file-uses'
import { expectStatus, json, streamStatus } from './helpers/api'
import { authorOf, draftLecture, lectureFixture, offerMedia, prepareNarration as prepareAll } from './helpers/authoring'
import { sampleLesson, spoken, firstPage, lessonSave } from './helpers/lessons'
import { evenTimes, fishAudioDouble, spokenAudio } from './helpers/fish-audio'
import { sql } from './helpers/fixtures'
import { organization } from './helpers/organizations'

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

/** The clips the lecture claims, each stored under its own name. */
async function claimsOf(lecture: string) {
  const { results } = await env.DB.prepare('SELECT clip FROM lecture_narration WHERE lecture_id = ? ORDER BY clip')
    .bind(lecture).all<{ clip: string }>()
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

/** The lecture fixture in an organization that offers speech. */
async function spokenFixture() {
  const org = await organization()
  await offerMedia(org)
  return lectureFixture({}, org)
}

describe('prepared lecture narration', () => {
  it('synthesizes each distinct step once, in the lesson\'s language and the voice, and maps each step to its clip', async () => {
    const { lecture, revision, author } = await spokenFixture()
    const path = `/lectures/${lecture}`
    const [first, second] = ownTexts()
    const lesson = { ...saying(first, second), lang: 'es' }
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    expect((await draftLecture(author, lecture)).narration).toBeNull()

    const prepared = await json(await author(`${path}/narration`, 'POST'))
    // The silent step that asks a choice has no clip.
    expect(prepared).toEqual({ revision: revision + 1, narration: { s1: oneClip, s2: oneClip }, remaining: 0 })
    expect(prepared.narration.s1).not.toEqual(prepared.narration.s2)
    expect(fishAudioDouble.calls).toEqual([first, second].map(text => expect.objectContaining({
      path: 'tts/stream/with-timestamp', body: { text, format: 'mp3', mp3_bitrate: 64, reference_id: 'test-voice', language: 'es' },
    })))
    expect((await draftLecture(author, lecture)).narration).toEqual(prepared.narration)

    // Preparing again synthesizes nothing.
    expect(await json(await author(`${path}/narration`, 'POST'))).toEqual(prepared)
    expect(fishAudioDouble.calls).toHaveLength(2)

    // An edited step has no narration until it is prepared, and only its text is synthesized.
    const edited = structuredClone(lesson)
    firstPage(edited).steps[1]!.say = `${first} Then write the answer with its unit.`
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(revision + 1, edited)), 200)
    expect((await draftLecture(author, lecture)).narration).toEqual({ s1: prepared.narration.s1 })
    const again = await json(await author(`${path}/narration`, 'POST'))
    expect(spokenTexts().slice(2)).toEqual([firstPage(edited).steps[1]!.say])
    expect(again.narration).toEqual({ s1: prepared.narration.s1, s2: oneClip })
    expect(again.narration.s2).not.toEqual(prepared.narration.s2)
  })

  it('synthesizes steps that say the same once, and voices the same text in another language as its own clip', async () => {
    const { lecture, revision, lectureDetails, module, author } = await spokenFixture()
    const text = ownText()
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const { narration } = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    expect(narration.s1).toEqual(narration.s2)
    expect(spokenTexts()).toEqual([text])

    const french = newId()
    await expectStatus(author(`/lectures/${french}`, 'PUT', { ...lectureDetails, moduleId: module, revision: null }), 200)
    await expectStatus(author(`/lectures/${french}/lesson`, 'PUT', lessonSave(0, { ...saying(text), lang: 'fr' })), 200)
    const other = (await json(await author(`/lectures/${french}/narration`, 'POST'))).narration
    expect(other.s1).not.toEqual(narration.s1)
    expect(fishAudioDouble.calls.map(call => (call.body as { language: string }).language)).toEqual(['en', 'fr'])
  })

  it('voices a lesson in the voice and at the pace the site sets for its language', async () => {
    const { org, lecture, revision, author } = await spokenFixture()
    const text = ownText('先算占用面积，再算允许面积。')
    await sql("INSERT INTO ai_speech_voices (organization_id, language, voice, speed) VALUES (?, 'zh', 'mandarin-voice', 1.1)", org.id)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, { ...saying(text), lang: 'zh-Hans' })), 200)
    await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    expect(fishAudioDouble.calls).toEqual([expect.objectContaining({
      body: { text, format: 'mp3', mp3_bitrate: 64, reference_id: 'mandarin-voice', language: 'zh-Hans', prosody: { speed: 1.1 } },
    })])
  })

  it('claims the clips another lecture keeps without synthesizing them, also once that lecture is deleted', async () => {
    const { org, lecture, revision, lectureDetails, module, author } = await spokenFixture()
    const [first, second] = ownTexts()
    const lesson = saying(first, second)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    const prepared = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    expect(fishAudioDouble.calls).toHaveLength(2)
    // Each clip is stored under its own name, the hash of what decides its audio.
    const clips = Object.values(prepared.narration as LessonNarration).flatMap(step => step.clips).sort()
    expect(await claimsOf(lecture)).toEqual(clips)
    for (const clip of clips) expect(new Uint8Array(await (await env.FILES.get(`${org.id}/${clip}`))!.arrayBuffer())).toEqual(spokenAudio)

    // Another lecture that says the same claims the clips its sibling keeps, without synthesizing them.
    const sibling = newId()
    await expectStatus(author(`/lectures/${sibling}`, 'PUT', { ...lectureDetails, moduleId: module, revision: null }), 200)
    await expectStatus(author(`/lectures/${sibling}/lesson`, 'PUT', lessonSave(0, lesson)), 200)
    expect((await json(await author(`/lectures/${sibling}/narration`, 'POST'))).narration).toEqual(prepared.narration)
    expect(fishAudioDouble.calls).toHaveLength(2)
    expect(await claimsOf(sibling)).toEqual(clips)

    // A deleted lecture's claims stay until the sweep judges them, so a lecture saying the same text meanwhile claims the
    // clips they keep; the sweep then drops the deleted lectures' claims and keeps the clips the new lecture says.
    for (const id of [lecture, sibling]) await expectStatus(author(`/lectures/${id}`, 'DELETE'), 204)
    const again = newId()
    await expectStatus(author(`/lectures/${again}`, 'PUT', { ...lectureDetails, moduleId: module, revision: null }), 200)
    await expectStatus(author(`/lectures/${again}/lesson`, 'PUT', lessonSave(0, lesson)), 200)
    expect((await json(await author(`/lectures/${again}/narration`, 'POST'))).narration).toEqual(prepared.narration)
    expect(fishAudioDouble.calls).toHaveLength(2)
    await sweepLater()
    expect([await claimsOf(lecture), await claimsOf(sibling), await claimsOf(again)]).toEqual([[], [], clips])
    for (const clip of clips) expect(await env.FILES.head(`${org.id}/${clip}`)).not.toBeNull()
  })

  it('keeps a clip already stored under its name instead of synthesizing or storing it again', async () => {
    const { lecture, revision, author } = await spokenFixture()
    const text = ownText()
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const prepared = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    const [clip] = prepared.narration.s1.clips as [string]
    expect(spokenTexts()).toEqual([text])

    // A clip stored but not claimed, as by a preparation that stopped before its batch, is claimed as it is.
    await sql('DELETE FROM stored_files WHERE key = ?', clip)
    expect(await json(await author(`/lectures/${lecture}/narration`, 'POST'))).toEqual(prepared)
    expect(spokenTexts()).toEqual([text])
    expect(await claimsOf(lecture)).toEqual([clip])
  })

  it('keeps the take a concurrent preparation stored first, as speech differs from one synthesis to the next', async () => {
    const { org, lecture, revision, author } = await spokenFixture()
    const text = ownText()
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, saying(text))), 200)
    const prepared = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    const [clip] = prepared.narration.s1.clips as [string]
    // The clip is gone, and another preparation stores its own take under its name while this one synthesizes.
    await sql('DELETE FROM lecture_narration WHERE clip = ?', clip)
    await sql('DELETE FROM stored_files WHERE key = ?', clip)
    await env.FILES.delete(`${org.id}/${clip}`)
    const other = new TextEncoder().encode('another take of the same narration')
    fishAudioDouble.duringNextRequest(() => env.FILES.put(`${org.id}/${clip}`, other))
    expect(await json(await author(`/lectures/${lecture}/narration`, 'POST'))).toEqual(prepared)
    expect(spokenTexts()).toEqual([text, text])
    expect(new Uint8Array(await (await env.FILES.get(`${org.id}/${clip}`))!.arrayBuffer())).toEqual(other)
    expect(await claimsOf(lecture)).toEqual([clip])
  })

  it('needs an author who may write there, and a speech provider', async () => {
    const { org, lecture, author, collection } = await lectureFixture()
    const path = `/lectures/${lecture}/narration`
    expect(await json(await author(path, 'POST'), 503)).toEqual({ error: 'ai_unavailable' })
    await offerMedia(org)
    const [publisher, learner] = [await org.member('publisher'), await org.member('learner', 'learner')]
    await org.give(publisher.id, 'publisher', collection)
    expect(await json(await authorOf(org, publisher)(path, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    expect((await authorOf(org, learner)(path, 'POST')).status).toBe(404)
    expect((await author(`/lectures/${newId()}/narration`, 'POST')).status).toBe(404)
    expect(fishAudioDouble.calls).toEqual([])
    // Another organization's key and clips are its own.
    await prepareAll(author, lecture)
    const other = await spokenFixture()
    await prepareAll(other.author, other.lecture)
    expect(spokenTexts()).toEqual([...spoken, ...spoken])
  })

  it('is prepared by the member whose learning it is, where they may use voices, and played to them alone', async () => {
    const org = await organization()
    await offerMedia(org)
    const collection = await org.collection()
    await org.open(collection)
    const role = async (name: string, ...permissions: string[]) => (await json(await org.call(org.owner, '/roles', 'POST', { name, permissions }), 201)).id
    const alice = await org.member('alice', await role('Maker', 'learning.view', 'learning.create'))
    const mine = authorOf(org, alice)
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { collectionId: collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, title: 'Ratios', objectives: '', references: [], practice: null, revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    expect(await json(await mine(`/lectures/${lecture}/narration`, 'POST'), 403)).toEqual({ error: 'not_allowed' })
    await org.give(alice.id, await role('Voices', 'speech.use'))
    const { narration } = await prepareAll(mine, lecture)
    expect(Object.keys(narration!)).toEqual(['s1', 's2'])
    const played = (who = alice) => streamStatus(org.call(who, `/authoring/lectures/${lecture}/narration/${narration!.s1!.clips[0]}`))
    expect([await played(), await played(org.owner)]).toEqual([200, 404])
    expect((await org.audited()).filter(entry => entry.action === 'lecture.narration_prepared')).toEqual([])
  })

  it('is needed before a lecture is published, and then plays to its authors and its learners', async () => {
    const { org, collection, author, learning, module, lecture, publish, revision } = await spokenFixture()
    const [learner, stranger] = [await org.member('learner', 'learner'), await org.member('stranger')]
    const path = `/lectures/${lecture}`
    const [first, second] = ownTexts()
    // Both narrated steps say the same.
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(revision, saying(first))), 200)
    const all = (at: number) => publish(['learning', learning, 0], ['module', module, 0], ['lecture', lecture, at])
    // Publishing synthesizes nothing: it says what is missing.
    expect(await json(await all(revision + 1), 409)).toEqual({ error: 'not_ready', problems: [{ code: 'narration_missing', count: 1, item: { kind: 'lecture', id: lecture, title: 'Study and practise' } }] })
    expect(fishAudioDouble.calls).toEqual([])
    const [shared] = (await prepareAll(author, lecture)).narration!.s1!.clips as [string]
    const plays = (who: typeof learner, clip: string) => streamStatus(org.call(who, `/authoring${path}/narration/${clip}`))
    expect(await plays(learner, shared)).toBe(404)
    await expectStatus(all(revision + 1), 200)
    const played = await org.call(learner, `/authoring${path}/narration/${shared}`)
    expect([played.status, played.headers.get('Content-Type'), played.headers.get('Cache-Control')]).toEqual([200, 'audio/mpeg', `private, max-age=${storedFileLimits.cacheSeconds}, immutable`])
    expect(new Uint8Array(await played.arrayBuffer())).toEqual(spokenAudio)
    expect([await plays(org.owner, shared), await plays(stranger, shared), await plays(org.owner, '0'.repeat(64)), await plays(org.owner, 'not-a-clip')]).toEqual([200, 404, 404, 400])
    // Someone let into this one module hears it too; closing the collection ends it for all learners.
    await org.letIn(stranger.id, module)
    expect(await plays(stranger, shared)).toBe(200)

    // A clip of the draft only plays for authors until the lecture is published again.
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(revision + 1, saying(first, second))), 200)
    const [added] = (await prepareAll(author, lecture)).narration!.s2!.clips as [string]
    expect([await plays(org.owner, added), await plays(learner, added), await plays(learner, shared)]).toEqual([200, 404, 200])
    await expectStatus(publish(['lecture', lecture, revision + 2]), 200)
    expect(await plays(learner, added)).toBe(200)
    await org.open(collection, false)
    expect([await plays(learner, added), await plays(stranger, added), await plays(org.owner, added)]).toEqual([404, 404, 200])
  })

  it('prepares a lesson of two hundred narrated steps in rounds, then publishes it', async () => {
    const { lecture, revision, author, publish } = await spokenFixture()
    const note = newId().slice(-12)
    const steps = Array.from({ length: 200 }, (_, index) => ({ id: `n${index}`, say: `Step ${index + 1} of lesson ${note}.`, ops: [] }))
    const lesson: LessonDocument = { ...sampleLesson(), pages: [{ ...firstPage(sampleLesson()), steps: [...firstPage(sampleLesson()).steps, ...steps] }] }
    lesson.pages[0]!.steps = lesson.pages[0]!.steps.map(step => step.id === 's1' || step.id === 's2' ? { ...step, say: `${step.say} ${note}` } : step)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    const total = 202
    expect((await json(await publish(['lecture', lecture, revision + 1]), 409)).problems).toMatchObject([{ code: 'narration_missing', count: total }])
    // Each round synthesizes what one request may, and says how many remain.
    let remaining = total
    while (remaining) {
      const before = fishAudioDouble.calls.length
      const round = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
      expect(fishAudioDouble.calls.length - before).toBe(Math.min(remaining, narrationLimits.clipsPerRequest))
      expect(round.remaining).toBe(Math.max(0, remaining - narrationLimits.clipsPerRequest))
      remaining = round.remaining
    }
    expect(fishAudioDouble.calls).toHaveLength(total)
    expect(await claimsOf(lecture)).toHaveLength(total)
    await expectStatus(publish(['lecture', lecture, revision + 1]), 200)
  }, roundsTestMs)

  it('says a long narration in clips split between sentences, each within a clip, a round saying at most what one request may', async () => {
    const { lecture, revision, author } = await spokenFixture()
    const note = newId().slice(-12)
    const sentences = Array.from({ length: 160 }, (_, index) => `Sentence ${index + 1} of narration ${note} explains one more detail of the method.`)
    const long = sentences.join(' ')
    expect(long.length).toBeGreaterThan(2 * narrationLimits.clipChars)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, saying(long, ownText()))), 200)
    const { narration } = await prepareAll(author, lecture)
    const said = spokenTexts().slice(0, narration!.s1!.clips.length)
    expect(narration!.s1!.clips.length).toBeGreaterThanOrEqual(3)
    expect(said.every(text => text.length <= narrationLimits.clipChars && /\.$/.test(text))).toBe(true)
    expect(said.join(' ')).toBe(long)
    expect(new Set(narration!.s1!.clips).size).toBe(narration!.s1!.clips.length)
  })

  it('stays missing while the speech provider fails', async () => {
    const { lecture, author, publish } = await spokenFixture()
    fishAudioDouble.available = false
    expect(await json(await author(`/lectures/${lecture}/narration`, 'POST'), 502)).toEqual({ error: 'narration_failed' })
    expect((await json(await publish(['lecture', lecture, 1]), 409)).problems).toMatchObject([{ code: 'narration_missing' }])
    fishAudioDouble.available = true
    await prepareAll(author, lecture)
    await expectStatus(publish(['lecture', lecture, 1]), 200)
  })

  it('sweeps clips once no lecture says their text', async () => {
    const fixture = await spokenFixture()
    const { org, lecture, author, publish } = fixture
    const path = `/lectures/${lecture}`
    const text = ownText()
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(fixture.revision, saying(text))), 200)
    const revision = fixture.revision + 1
    await prepareAll(author, lecture)
    await expectStatus(publish(['lecture', lecture, revision]), 200)
    const [original] = (await draftLecture(author, lecture)).narration!.s1!.clips
    // A clip is used while a step's narration holds its text, so the new narration says something else.
    await expectStatus(author(`${path}/lesson`, 'PUT', lessonSave(revision, saying(ownText('Say it another way.')))), 200)
    const [replacement] = (await json(await author(`${path}/narration`, 'POST'))).narration.s1.clips as string[]
    const stray = (newId() + newId()).replaceAll('-', '')
    await env.FILES.put(`${org.id}/${stray}`, spokenAudio)
    const stored = (key: string) => env.FILES.head(`${org.id}/${key}`)
    // The publication still says the original text.
    await sweepLater()
    expect(await stored(original)).not.toBeNull()
    expect(await stored(replacement)).not.toBeNull()
    expect(await stored(stray)).toBeNull()
    await expectStatus(publish(['lecture', lecture, revision + 1]), 200)
    await sweepLater()
    expect(await stored(original)).toBeNull()
    expect(await stored(replacement)).not.toBeNull()
    expect(await claimsOf(lecture)).toEqual([replacement])
  })

  it('sweeps a clip that several lectures said once the last of them says something else', async () => {
    const { org, lecture, module, lectureDetails, revision, author } = await spokenFixture()
    const [text, sibling] = [ownText(), newId()]
    await expectStatus(author(`/lectures/${sibling}`, 'PUT', { ...lectureDetails, moduleId: module, revision: null }), 200)
    const write = (id: string, at: number, said: string) => expectStatus(author(`/lectures/${id}/lesson`, 'PUT', lessonSave(at, saying(said))), 200)
    await write(lecture, revision, text)
    await write(sibling, 0, text)
    for (const id of [lecture, sibling]) await prepareAll(author, id)
    const [clip] = await claimsOf(lecture)
    expect(await claimsOf(sibling)).toContain(clip)
    const stored = () => env.FILES.head(`${org.id}/${clip}`)

    // They change on different days. In between, the one that changed first is not looked at again.
    await write(lecture, revision + 1, ownText())
    await sweepLater()
    expect([(await claimsOf(lecture)).includes(clip!), (await claimsOf(sibling)).includes(clip!)]).toEqual([false, true])
    expect(await stored()).not.toBeNull()
    await write(sibling, 1, ownText())
    await sweepLater()
    expect(await stored()).toBeNull()
  })

  it('keeps a clip whose text is taken out and put back before the sweep, and drops those of a page taken out', async () => {
    const { org, lecture, revision, author } = await spokenFixture()
    const text = ownText()
    const said = saying(text)
    const more = { ...firstPage(said), id: 'more', regions: [{ id: 'more-notes', kind: 'flow' as const, box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ id: 'more-words', region: 'more-notes', kind: 'text' as const, text: 'More.', color: 'ink' as const }], steps: [{ id: 'more-step', say: ownText('One more thing.'), ops: [{ op: 'add' as const, id: 'more-words' }] }] }
    const write = (at: number, lesson: LessonDocument) => expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(at, lesson)), 200)
    await write(revision, { ...said, pages: [...said.pages, more] })
    await prepareAll(author, lecture)
    const clips = (await draftLecture(author, lecture)).narration!
    await write(revision + 1, { ...saying(ownText()), pages: [...saying(ownText()).pages, more] })
    await write(revision + 2, said)
    await sweepLater()
    expect(await claimsOf(lecture)).toEqual(clips.s1!.clips)
    expect(await env.FILES.head(`${org.id}/${clips['more-step']!.clips[0]}`)).toBeNull()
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
    const fixture = await spokenFixture()
    const { lecture, author } = fixture
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(fixture.revision, timedLesson(say, lang))), 200)
    return { ...fixture, prepared: await prepareAll(author, lecture) as { narration: LessonNarration } }
  }

  it('is given to its authors with when each phrase it names is said, and not every word', async () => {
    const { lecture, author, prepared: { narration } } = await timedLecture(`Close it and current flows through ${ownWord()}.`)
    // The double says one of the seven words a second, each in half of it.
    expect(narration).toEqual({ s1: oneClip, s2: { clips: [clip], phrases: [{ said: 'current flows', nth: 1, start: 3 / 7, end: 4.5 / 7 }] } })
    expect((await draftLecture(author, lecture)).narration).toEqual(narration)
  })

  it('keeps the times of the take that is stored, whichever preparation made it', async () => {
    const say = `Close it and current flows through ${ownWord()}.`
    const { org, lecture, author, prepared } = await timedLecture(say)
    const [timed] = prepared.narration.s2!.clips as [string]
    const [take, words] = [await env.FILES.get(`${org.id}/${timed}`), await timesOf(timed)]
    const [audio, metadata] = [await take!.arrayBuffer(), take!.customMetadata!]
    expect(metadata).toEqual({ words })
    await sql('DELETE FROM lecture_narration WHERE clip = ?', timed)
    await sql('DELETE FROM stored_files WHERE key = ?', timed)
    expect(await timesOf(timed)).toBeNull()
    await env.FILES.delete(`${org.id}/${timed}`)
    // This preparation's own take is slower; another stores the first take while it is synthesized.
    fishAudioDouble.times = text => evenTimes(text).map(word => ({ ...word, start: word.start * 2, end: word.end * 2 }))
    fishAudioDouble.duringNextRequest(() => env.FILES.put(`${org.id}/${timed}`, audio, { customMetadata: metadata }))
    expect(await json(await author(`/lectures/${lecture}/narration`, 'POST'))).toEqual(prepared)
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
    const { org, lecture, revision, author, prepared } = await timedLecture(`Close it and current flows through ${ownWord()}.`)
    const [timed] = prepared.narration.s2!.clips as [string]
    expect(await timesOf(timed)).not.toBeNull()
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision + 1, saying(ownText()))), 200)
    await sweepLater()
    expect(await env.FILES.head(`${org.id}/${timed}`)).toBeNull()
    expect(await timesOf(timed)).toBeNull()
  })
})
