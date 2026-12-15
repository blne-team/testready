import { env } from 'cloudflare:workers'
import { aiTraceRetentionLimits, dayMs, newId, speechClipFormat, tutorConversationLimits, tutorLimits, tutorRecordingLimits } from '@testready/shared'
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { removeExpiredTutorRecords } from '../src/tutor/conversations'
import { seedModelProfile } from './helpers/ai'
import { account, api, call, expectStatus, json, manage, upload } from './helpers/api'
import { fishAudioDouble, transcript } from './helpers/fish-audio'
import { recordedQuestion } from './helpers/learning'
import { speechClip } from './helpers/materials'
import {
  command, grant, mixedQuestions, owner, publishedPractice, reachShortAnswer, searching, signedIn, sql, startAttempt, written,
} from './helpers/fixtures'
import { learningFixture } from './helpers/learning'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'
import { askTutor, conversationPath, conversationsPath, practicePlace, reportTurn, searchQuestion, turnReply } from './helpers/tutor'


/** A learner's answered practice question. */
async function answeredQuestion() {
  const staff = await owner()
  const practice = await publishedPractice(staff.cookie, mixedQuestions())
  const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.answers', 'practice.explain', ...searching] })
  const { path } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
  const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
  const questionId = practice.questions[4]!.id
  await json(await command(learner.cookie, path, revision, { type: 'answer', questionId, response: written(acceptedShortAnswer) }))
  return { staff, learner, place: practicePlace(path, questionId) }
}

/** A reader of a published learning, asking in a conversation about the lecture. */
async function learningConversation() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  return { ...fixture, place: { learningId: fixture.learningId, lectureId: fixture.lectureId } }
}
/** What a question about the published lecture sends of its board: the lesson before its first step, nothing selected. */
const lectureBoard = { lesson: { revision: 1, step: 0, boxes: [] }, pageSpots: [], selection: [] }

/** The kinds of conversation, each with a learner and a first question that names its place. */
const kinds = {
  search: async () => {
    const learner = await signedIn('alice', { permissions: searching })
    return { learner, first: { ...searchQuestion, place: {} } }
  },
  practice: async () => {
    const { learner, place } = await answeredQuestion()
    return { learner, first: { kind: 'practice' as const, place } }
  },
  learning: async () => {
    const { reader, place } = await learningConversation()
    return { learner: reader, first: { kind: 'learning' as const, place, question: 'Summarise the method', board: lectureBoard } }
  },
}

beforeAll(() => seedModelProfile())

/**
 * Each place a learner can speak a question at, with the question's kind and place, and for a place that can go while the
 * question is transcribed, how it goes.
 */
const voicePlaces = {
  search: async () => ({ learner: await signedIn('alice', { permissions: searching }), kind: 'search' as const, place: {}, withdraw: undefined }),
  practice: async () => {
    const { learner, place } = await answeredQuestion()
    return { learner, kind: 'practice' as const, place, withdraw: undefined }
  },
  lecture: async () => {
    const { reader, place, lectureId } = await learningConversation()
    return { learner: reader, kind: 'learning' as const, place, withdraw: () => sql(`UPDATE learning_lectures
      SET publication = NULL, published_revision = NULL, published_module_id = NULL WHERE id = ?`, lectureId) }
  },
  board: async () => {
    const { reader, learningId, learningPath } = await learningConversation()
    await grant(reader.id, 'learning.boards')
    const boardId = newId()
    await expectStatus(call(`${learningPath}/boards/${boardId}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Ratios' } }), 200)
    return { learner: reader, kind: 'learning' as const, place: { learningId, boardId }, withdraw: () => sql('DELETE FROM learning_boards WHERE id = ?', boardId) }
  },
}

describe.each(Object.entries(voicePlaces))('a question spoken at a %s', (_place, setUp) => {
  it('is transcribed through the one voice route for learners who may ask there', async () => {
    const { learner, kind, place, withdraw } = await setUp()
    const speech = (cookie: string, recording = recordedQuestion) =>
      upload(`${api}/tutor/transcriptions?${new URLSearchParams({ kind, ...place, locale: 'en' })}`, cookie, speechClipFormat.type, recording)
    expect(await json(await speech(learner.cookie))).toEqual({ text: transcript })
    expect(fishAudioDouble.calls.at(-1)).toMatchObject({ path: 'asr', model: 'transcribe-2-pro', body: { language: 'en', ignoreTimestamps: 'true' } })
    expect((await speech(learner.cookie, new Uint8Array(100))).status).toBe(400)
    expect((await speech(learner.cookie, speechClip(tutorRecordingLimits.durationMs + 1000))).status).toBe(400)
    // A Search place is each sign-in's own; another learner cannot ask at a practice answer, a learning or a board of someone else's.
    const other = await signedIn('other-speaker', { permissions: ['learning.view', 'learning.boards', 'practice.view', 'practice.answers',
      'practice.explain', 'search.view', 'search.explain', 'learning.explain'] })
    expect((await speech(other.cookie)).status).toBe(kind === 'search' ? 200 : 404)
    expect((await speech((await signedIn('no-tutor', { permissions: ['learning.view', 'learning.boards', 'practice.view', 'search.view'] })).cookie)).status).toBe(403)
    // A place that goes while the question is transcribed is no longer answered.
    if (withdraw) {
      fishAudioDouble.duringNextRequest(withdraw)
      expect((await speech(learner.cookie)).status).toBe(404)
    }
  })
})


describe('tutor conversations', () => {
  describe.each(Object.entries(kinds))('%s', (_kind, setUp) => {
    it('replays a retried submission and refuses a different request under it', async () => {
      const { learner, first } = await setUp()
      const id = newId()
      const submissionId = newId()
      const body = { ...first, locale: 'en', previous: 0, submissionId }
      const ask = (sent: Parameters<typeof askTutor>[1]) => askTutor(learner.cookie, sent, id)
      const recorded = await json(await ask(body))
      expect(recorded.conversation).toMatchObject({ id, place: { kind: first.kind } })
      const calls = modelProvider.calls.length
      const replayed = await json(await ask(body))
      expect(replayed.turn).toEqual({ ...recorded.turn, reply: expect.objectContaining({ explanation: recorded.turn.reply.explanation }) })
      expect(replayed.conversation).toMatchObject({ id })
      expect(await json(await ask({ ...body, question: 'Something else entirely' }), 409)).toEqual({ error: 'conversation_changed' })
      expect(modelProvider.calls).toHaveLength(calls)

      const followUp = { kind: first.kind, locale: 'en', previous: 1, submissionId: newId(), question: 'Why does that matter here?', ...'board' in first && { board: first.board } }
      const second = await json(await ask(followUp))
      expect(second.turn.index).toBe(2)
      expect(second.conversation).toBeUndefined()
      expect((await json(await ask(followUp))).turn.id).toBe(second.turn.id)
      // A question that does not follow the last turn the learner saw is refused before inference, and of two that follow
      // it at once, as from two tabs, one is recorded.
      expect(await json(await ask({ ...followUp, submissionId: newId() }), 409)).toEqual({ error: 'conversation_changed' })
      const competing = await Promise.all(['First tab', 'Second tab'].map(question => ask({ ...followUp, previous: 2, submissionId: newId(), question })))
      expect(competing.map(response => response.status).sort()).toEqual([200, 409])
      const page = await json(await call(conversationPath(id), { cookie: learner.cookie }))
      expect(page.turns.map((turn: { index: number }) => turn.index)).toEqual([1, 2, 3])
      expect(page.available).toBe(true)
    })
  })

  it('lets a learner report a learning turn, which the owner reviews with what it was about', async () => {
    const { staff, reader, place } = await learningConversation()
    const reply = await turnReply(askTutor(reader.cookie, { kind: 'learning', place, question: 'Summarise the method', board: lectureBoard }))
    expect((await reportTurn((await signedIn('learning-peer')).cookie, reply.turnId)).status).toBe(404)
    await expectStatus(reportTurn(reader.cookie, reply.turnId), 204)
    const { reports } = await json(await manage(staff.cookie, '/data/tutor-reports'))
    expect(reports[0]).toMatchObject({ id: reply.turnId, kind: 'learning', title: 'Summarise the method' })
    const report = await json(await manage(staff.cookie, `/data/tutor-reports/${reply.turnId}`))
    expect(report).toMatchObject({
      kind: 'learning', question: 'Summarise the method', context: { kind: 'learning', learning: 'Foundations', lecture: 'Study and practise', board: null },
    })
    const page = await json(await call(conversationPath(reply.after.conversationId), { cookie: reader.cookie }))
    expect(page.turns[0].reported).toBe(true)
  })

  it('saves the content of runs until the learner turns saving off, which deletes it, keeping the conversation and run metadata', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const reply = await turnReply(askTutor(learner.cookie, searchQuestion))
    const savedContent = async () => (await env.DB.prepare('SELECT content FROM tutor_runs WHERE user_id = ? ORDER BY started_at')
      .bind(learner.id).all<{ content: string | null }>()).results.map(row => row.content && JSON.parse(row.content))
    const [saved] = await savedContent()
    expect(saved.prompt).toContain(searchQuestion.question)
    expect(saved.instructions).toMatch(/^You tutor one learner in English/)
    expect(saved.reply).toBe(saved.steps.at(-1).text.trim())

    const setPreference = (body: object) => call(`${api}/account/preferences`, { cookie: learner.cookie, method: 'PUT', body })
    expect((await setPreference({ saveAiConversations: 'no' })).status).toBe(400)
    expect((await setPreference({ saveAiConversations: false, extra: true })).status).toBe(400)
    await expectStatus(setPreference({ saveAiConversations: false }), 204)
    expect((await account(learner.cookie)).preferences.saveAiConversations).toBe(false)
    expect(await savedContent()).toEqual([null])
    // The conversation keeps its turns until they expire, and later runs keep their metadata but no content.
    expect((await json(await call(conversationPath(reply.after.conversationId), { cookie: learner.cookie }))).turns).toHaveLength(1)
    await turnReply(askTutor(learner.cookie, { ...searchQuestion, question: 'And then?' }, reply.after), reply.after.conversationId)
    expect(await savedContent()).toEqual([null, null])
    const traces = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ?').bind(learner.id).all<{ trace: string }>()
    expect(traces.results.map(row => JSON.parse(row.trace).modelRounds.length)).toEqual([1, 1])

    await expectStatus(setPreference({ saveAiConversations: true }), 204)
    await turnReply(askTutor(learner.cookie, searchQuestion))
    expect((await savedContent()).at(-1).prompt).toContain(searchQuestion.question)
  })

  it('lists the learner\'s recent conversations only for kinds that name their places', async () => {
    const { learner } = await kinds.search()
    expect((await call(`${conversationsPath}/recent?kind=search`, { cookie: learner.cookie })).status).toBe(400)
    expect(await json(await call(`${conversationsPath}/recent?kind=learning`, { cookie: learner.cookie }))).toEqual({ conversations: [] })
  })

  it('does not take reports of Search turns', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const reply = await turnReply(askTutor(learner.cookie, searchQuestion))
    expect((await reportTurn(learner.cookie, reply.turnId)).status).toBe(404)
  })

  it('lists a place\'s conversations, newest first, and lets only their learner delete them', async () => {
    const { reader, peer, place } = await learningConversation()
    const older = await turnReply(askTutor(reader.cookie, { kind: 'learning', place, question: 'First question', board: lectureBoard }))
    const newer = await turnReply(askTutor(reader.cookie, { kind: 'learning', place, question: 'Second question', board: lectureBoard }))
    const list = (cookie: string, query: Record<string, string>) =>
      call(`${conversationsPath}?${new URLSearchParams({ kind: 'learning', ...query })}`, { cookie })
    const { conversations } = await json(await list(reader.cookie, place))
    expect(conversations.map((entry: { id: string }) => entry.id)).toEqual([newer.after.conversationId, older.after.conversationId])
    expect(conversations[0]).toMatchObject({ title: 'Second question', place: { kind: 'learning', ...place, boardId: null } })
    expect((await json(await list(reader.cookie, { learningId: place.learningId }))).conversations).toEqual([])
    expect((await list(peer.cookie, place)).status).toBe(404)
    expect((await call(conversationPath(older.after.conversationId), { cookie: peer.cookie })).status).toBe(404)
    expect((await call(conversationPath(older.after.conversationId), { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(call(conversationPath(older.after.conversationId), { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_turns WHERE id = ?').bind(older.turnId).first('count')).toBe(0)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_runs WHERE id = ?').bind(older.turnId).first('count')).toBe(1)
  })

  it('takes steers only for a run in the learner\'s own conversation', async () => {
    const alice = await signedIn('alice', { permissions: searching })
    const bob = await signedIn('bob', { permissions: searching })
    const bobs = await turnReply(askTutor(bob.cookie, searchQuestion))
    const alices = await turnReply(askTutor(alice.cookie, searchQuestion))
    const run = async (conversationId: string) => {
      const id = newId()
      await sql(`INSERT INTO active_tutor_runs (id, user_id, kind, conversation_id, expires_at) VALUES (?, ?, 'search', ?, ?)`,
        id, alice.id, conversationId, Date.now() + tutorLimits.activeMs)
      return id
    }
    const steer = (id: string) => call(`${api}/tutor/runs/${id}/steers`, { cookie: alice.cookie, method: 'POST', body: { text: 'Shorter, please.' } })
    expect((await steer(await run(bobs.after.conversationId))).status).toBe(404)
    await expectStatus(steer(await run(alices.after.conversationId)), 204)
    // The run that records a conversation's first turn steers before the conversation exists.
    await expectStatus(steer(await run(newId())), 204)
    expect((await call(`${api}/tutor/runs/${await run(newId())}/steers`, { cookie: bob.cookie, method: 'POST', body: { text: 'Mine?' } })).status).toBe(404)
  })

  it('removes runs past the owner\'s trace retention, keeping Practice and learning turns, while Search conversations expire', async () => {
    const practice = await answeredQuestion()
    const learning = await learningConversation()
    const search = await signedIn('searcher', { permissions: searching })
    const explained = await turnReply(askTutor(practice.learner.cookie, { kind: 'practice', place: practice.place }))
    const studied = await turnReply(askTutor(learning.reader.cookie, { kind: 'learning', place: learning.place, question: 'Summarise the method', board: lectureBoard }))
    const searched = await turnReply(askTutor(search.cookie, searchQuestion))
    const runs = [explained, studied, searched].map(reply => reply.turnId)
    await env.DB.batch(runs.map(id => env.DB.prepare('UPDATE tutor_runs SET started_at = started_at - ? WHERE id = ?').bind(10 * dayMs, id)))
    await sql('UPDATE tutor_conversations SET expires_at = ? WHERE id = ?', Date.now() - 1, searched.after.conversationId)
    const runsLeft = () => env.DB.prepare(`SELECT COUNT(*) AS count FROM tutor_runs WHERE id IN (${runs.map(() => '?').join(', ')})`).bind(...runs).first('count')

    // Ten-day-old runs stay under the default retention, and go once the owner shortens it.
    await removeExpiredTutorRecords(env.DB)
    expect(await runsLeft()).toBe(3)
    const retention = async () => json(await manage(practice.staff.cookie, '/data/retention'))
    const setRetention = async (days: number) => json(await manage(practice.staff.cookie, '/data/retention', 'PUT', { days, revision: (await retention()).revision }))
    onTestFinished(() => setRetention(aiTraceRetentionLimits.defaultDays))
    await setRetention(7)
    await removeExpiredTutorRecords(env.DB)
    expect(await runsLeft()).toBe(0)
    for (const [{ cookie }, reply] of [[practice.learner, explained], [learning.reader, studied]] as const) {
      const page = await json(await call(conversationPath(reply.after.conversationId), { cookie }))
      expect(page.turns).toEqual([expect.objectContaining({ id: reply.turnId, reply: expect.objectContaining({ explanation: reply.explanation }) })])
      expect(page.available).toBe(true)
    }
    // A learning turn keeps being continued from and reported without its trace.
    await json(await askTutor(learning.reader.cookie, { kind: 'learning', question: 'And then?', board: lectureBoard }, studied.after))
    await expectStatus(reportTurn(learning.reader.cookie, studied.turnId), 204)
    expect(await json(await manage(learning.staff.cookie, `/data/tutor-reports/${studied.turnId}`))).toMatchObject({ trace: null, status: null, locale: 'en' })
    expect((await call(conversationPath(searched.after.conversationId), { cookie: search.cookie })).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_conversations WHERE id = ?').bind(searched.after.conversationId).first('count')).toBe(0)
  })

  it('ends a Search conversation when its continuity runs out', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const reply = await turnReply(askTutor(learner.cookie, searchQuestion))
    await sql('UPDATE tutor_conversations SET expires_at = ? WHERE id = ?', Date.now() - 1, reply.after.conversationId)
    expect((await call(conversationPath(reply.after.conversationId), { cookie: learner.cookie })).status).toBe(404)
    expect((await askTutor(learner.cookie, { ...searchQuestion, question: 'More?' }, reply.after)).status).toBe(404)
  })

  it('refuses a question past the conversation\'s turn limit', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const reply = await turnReply(askTutor(learner.cookie, searchQuestion))
    await sql('UPDATE tutor_turns SET turn_index = ? WHERE id = ?', tutorConversationLimits.turns, reply.turnId)
    const page = await json(await call(conversationPath(reply.after.conversationId), { cookie: learner.cookie }))
    expect(page.available).toBe(false)
    expect(await json(await askTutor(learner.cookie, { ...searchQuestion, question: 'More?' },
      { conversationId: reply.after.conversationId, index: tutorConversationLimits.turns }), 409)).toEqual({ error: 'conversation_full' })
  })
})
