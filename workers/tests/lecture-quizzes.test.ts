import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { aiUsageLimits, newId, type LectureSlide, type Question } from '@testready/shared'
import { usageDay } from '../src/ai/learner-model'
import { call, expectStatus, json } from './helpers/api'
import { systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import { command, reachShortAnswer, signedIn, sql, startAttempt, grant } from './helpers/fixtures'
import { simpleDeck, slideFields } from './helpers/decks'
import { learningFixture, sendTurn } from './helpers/learning'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'


beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const quizSlide = (set: { slug: string; version: number }, asked: Question) => ({
  ...slideFields('Check your understanding'), layout: 'quiz' as const, question: { ...set, id: asked.id },
})

/** A published deck with one quiz slide for each question type. */
async function quizFixture() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  await fixture.admit(fixture.peer)
  const { practice, lectureId, lectureDetails, revision, author: staffAuthor } = fixture
  const set = { slug: practice.resource, version: 1 }
  const cards = practice.questions.map(asked => quizSlide(set, asked))
  const deck = simpleDeck(...cards)
  await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, practice: null, revision }), 200)
  await expectStatus(staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision: revision + 1, deck }), 200)
  await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: revision + 2 }), 200)
  const quiz = (cookie: string, slideId: string, selected: string, lecture = lectureId) =>
    call(`${fixture.learningPath}/lectures/${lecture}/quizzes/${slideId}`, { cookie, method: 'PUT', body: { selected } })
  const lecture = async (cookie = fixture.reader.cookie) => (await json(await call(fixture.lecturePath, { cookie }))).lecture
  return { ...fixture, set, cards, deck, quiz, lecture }
}

describe('lecture quizzes', () => {
  it('are answered on the slide, graded by the Worker, and reveal the key only once answered', async () => {
    const { reader, practice, cards, quiz, lecture, learningPath, deck, baseItem } = await quizFixture()
    const [single, , trueFalse, fill, short] = practice.questions
    const before = await lecture()
    expect(before.quizzes).toEqual(cards.map((card, index) => ({
      slideId: card.id, result: null,
      question: { id: practice.questions[index]!.id, type: practice.questions[index]!.type, stem: practice.questions[index]!.stem, options: practice.questions[index]!.options },
    })))
    expect(before.deck).toEqual(deck)
    expect(JSON.stringify(before.deck)).not.toContain(short!.answer)
    const { canvas } = await json(await call(`${learningPath}/lectures/${before.id}/canvas`, { cookie: reader.cookie }))
    expect(canvas.base).toEqual([baseItem])

    // A wrong answer, then a better one replaces it.
    expect((await json(await quiz(reader.cookie, cards[0]!.id, 'B'))).result).toEqual({ selected: 'B', correct: false, answer: single!.answer, analysis: single!.analysis })
    expect((await json(await quiz(reader.cookie, cards[0]!.id, 'A'))).result).toMatchObject({ selected: 'A', correct: true })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM lecture_quiz_answers WHERE user_id = ?').bind(reader.id).first('count')).toBe(1)
    expect((await json(await quiz(reader.cookie, cards[1]!.id, 'CA'))).result.correct).toBe(true)
    expect((await json(await quiz(reader.cookie, cards[2]!.id, 'B'))).result).toMatchObject({ correct: true, answer: trueFalse!.answer })
    expect((await json(await quiz(reader.cookie, cards[3]!.id, ' Ohm '))).result).toMatchObject({ correct: true, answer: fill!.answer })
    // A short answer is graded by the learner's assigned model.
    expect((await json(await quiz(reader.cookie, cards[4]!.id, acceptedShortAnswer))).result)
      .toEqual({ selected: acceptedShortAnswer, correct: true, aiFeedback: 'Graded by the configured provider.', answer: short!.answer, analysis: short!.analysis })
    expect((await json(await quiz(reader.cookie, cards[4]!.id, 'Not sure'))).result.correct).toBe(false)

    // Choices that are not options of the question are refused.
    expect((await quiz(reader.cookie, cards[0]!.id, 'Z')).status).toBe(400)
    expect((await quiz(reader.cookie, cards[0]!.id, 'AB')).status).toBe(400)
    expect((await quiz(reader.cookie, cards[2]!.id, 'C')).status).toBe(400)

    const after = await lecture()
    expect(after.quizzes.map((entry: { result: { correct: boolean } | null }) => entry.result?.correct)).toEqual([true, true, true, true, false])
    expect(after.quizzes[0].result).toEqual({ selected: 'A', correct: true, answer: single!.answer, analysis: single!.analysis })
    const overview = (await json(await call(learningPath, { cookie: reader.cookie }))).learning
    expect(overview.lectures[0]).toMatchObject({ quizzes: 5, quizzesCorrect: 4 })
  })

  it('grade short answers only for learners who may use the tutor, and only on slides of readable lectures', async () => {
    const { reader, peer, cards, quiz, lectureId, lecture, admit, author: staffAuthor } = await quizFixture()
    const viewer = await signedIn('quiz-viewer', { permissions: ['learning.view'] })
    await admit(viewer)
    expect(await json(await quiz(viewer.cookie, cards[4]!.id, acceptedShortAnswer), 403)).toEqual({ error: 'not_allowed' })
    expect((await json(await quiz(viewer.cookie, cards[0]!.id, 'A'))).result.correct).toBe(true)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM lecture_quiz_answers WHERE user_id = ?').bind(viewer.id).first('count')).toBe(1)
    // Answers are each learner's own.
    expect((await lecture(peer.cookie)).quizzes[0].result).toBeNull()
    expect((await quiz((await signedIn('no-learning')).cookie, cards[0]!.id, 'A')).status).toBe(403)
    expect((await quiz(reader.cookie, newId(), 'A')).status).toBe(404)
    expect((await quiz(reader.cookie, cards[0]!.id, 'A', newId())).status).toBe(404)

    // When the author changes the card's question, the earlier answer no longer shows against it.
    await json(await quiz(reader.cookie, cards[0]!.id, 'A'))
    const { lecture: draft } = await json(await staffAuthor(`/lectures/${lectureId}`))
    const slides = (draft.deck.slides as LectureSlide[]).flatMap(slide => {
      if (slide.id === cards[1]!.id) return []
      return [slide.id === cards[0]!.id && slide.layout === 'quiz' ? { ...slide, question: cards[1]!.question } : slide]
    })
    await json(await staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision: draft.revision, deck: { slides } }))
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: draft.revision + 1 }), 200)
    expect((await lecture()).quizzes[0]).toMatchObject({ slideId: cards[0]!.id, result: null })

    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: draft.revision + 1 }), 200)
    expect((await quiz(reader.cookie, cards[0]!.id, 'A')).status).toBe(404)
  })

  it('give the tutor the learner\'s graded answers to the quiz slides they open, and never an unanswered key', async () => {
    const { reader, practice, cards, quiz, sessions, lectureId, baseItem } = await quizFixture()
    const [single] = practice.questions
    await json(await quiz(reader.cookie, cards[0]!.id, 'B'))
    const chat = `${sessions}/${newId()}`
    await json(await sendTurn(chat, reader.cookie, 'Why was I wrong?', { session: { lectureId }, slideId: cards[0]!.id, items: [baseItem.id] }))
    const { body } = modelProvider.lastChat()
    expect(userInput(body).quizAnswers).toEqual([{
      slideId: cards[0]!.id, question: { id: single!.id, type: single!.type, stem: single!.stem, options: single!.options },
      selected: 'B', correct: false, answer: single!.answer, analysis: single!.analysis,
    }])
    expect(userInput(body).selectedCanvasItems.map((item: { id: string }) => item.id)).toEqual([baseItem.id])
    expect(systemPrompt(body)).toMatch(/- work-through-mistakes: .*quiz slide/)
    expect(systemPrompt(body)).toMatch(/turn data has quizAnswers/)

    // The next quiz has no submitted answer, so the tutor gets no key.
    await json(await sendTurn(chat, reader.cookie, 'And this card?', { previous: 1, slideId: cards[1]!.id, items: [baseItem.id] }))
    expect(userInput(modelProvider.lastChat().body)).not.toHaveProperty('quizAnswers')
  })
})

describe('quiz grading integrity', () => {
  const answers = (user: string) => env.DB.prepare('SELECT selected, correct FROM lecture_quiz_answers WHERE user_id = ?').bind(user).all()

  it('keep a later answer when a slower grading finishes after it', async () => {
    const { reader, cards, quiz, lectureId } = await quizFixture()
    const short = cards[4]!
    // While the model grades, the learner's later answer to the same card is recorded.
    modelProvider.duringNextInference(() => sql(`INSERT INTO lecture_quiz_answers
      (user_id, lecture_id, slide_id, release_id, question_id, selected, correct, answered_at)
      SELECT ?, ?, ?, r.id, ?, 'Later answer', 0, ? FROM catalog_releases r WHERE r.slug = ?`,
    reader.id, lectureId, short.id, short.question.id, Date.now(), short.question.slug))
    expect(await json(await quiz(reader.cookie, short.id, acceptedShortAnswer), 409)).toEqual({ error: 'lecture_changed' })
    expect((await answers(reader.id)).results).toEqual([{ selected: 'Later answer', correct: 0 }])

    // The same holds when the learner had already answered before the slow grading began.
    modelProvider.duringNextInference(() => sql("UPDATE lecture_quiz_answers SET selected = 'Newest answer', answered_at = answered_at + 5 WHERE user_id = ?", reader.id))
    expect(await json(await quiz(reader.cookie, short.id, acceptedShortAnswer), 409)).toEqual({ error: 'lecture_changed' })
    expect((await answers(reader.id)).results).toEqual([{ selected: 'Newest answer', correct: 0 }])
    // Without a competing answer, a new grading replaces the old one.
    expect((await json(await quiz(reader.cookie, short.id, acceptedShortAnswer))).result.correct).toBe(true)
  })

  it('record a short-answer grade only while the learner keeps the tutor grant', async () => {
    const { reader, cards, quiz } = await quizFixture()
    modelProvider.duringNextInference(() => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.explain'", reader.id))
    expect(await json(await quiz(reader.cookie, cards[4]!.id, acceptedShortAnswer), 403)).toEqual({ error: 'not_allowed' })
    expect((await answers(reader.id)).results).toEqual([])
  })

  it('count short-answer grading against the daily AI allowance, in lectures and in Practice', async () => {
    const { reader, cards, quiz, practice } = await quizFixture()
    await json(await quiz(reader.cookie, cards[4]!.id, acceptedShortAnswer))
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ? AND day = ?').bind(reader.id, usageDay()).first<number>('tokens')
    expect(await used()).toBeGreaterThan(0)

    await sql('UPDATE ai_daily_usage SET tokens = ? WHERE user_id = ? AND day = ?', aiUsageLimits.defaultDailyTokens, reader.id, usageDay())
    expect(await json(await quiz(reader.cookie, cards[4]!.id, acceptedShortAnswer), 429)).toEqual({ error: 'ai_daily_limit' })
    // Objective answers need no model and stay available.
    expect((await json(await quiz(reader.cookie, cards[0]!.id, 'A'))).result.correct).toBe(true)

    await grant(reader.id, 'practice.view', 'practice.submit')
    const { path } = await startAttempt(reader.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(reader.cookie, path, practice.questions)
    expect(await json(await command(reader.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, option: acceptedShortAnswer }), 429))
      .toEqual({ error: 'ai_daily_limit' })
  })
})

describe('deck and canvas separation', () => {
  it('keeps notes anchored to a slide on the learner layer', async () => {
    const { reader, cards, lecturePath } = await quizFixture()
    const note = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 120, text: 'Mine', color: 'amber', anchor: { slide: cards[0]!.id } }
    expect((await call(`${lecturePath}/canvas`, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [note, cards[0]] } })).status).toBe(400)
    const { canvas } = await json(await call(`${lecturePath}/canvas`, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [note] } }))
    expect(canvas.items).toEqual([note])
  })

  it('keep steps and quizzes out of what the tutor can draw', async () => {
    const { reader, sessions, lectureId, set, practice } = await quizFixture()
    modelProvider.script(request => {
      if (userInput(request).question !== 'Add a quiz for me') return undefined
      if (toolResults(request.messages).size) return { content: 'I can explain instead.' }
      return { tool_calls: [
        toolCall('quiz', 'add_items', { items: [{ kind: 'quiz', x: 0, y: 0, width: 300, height: 200, text: 'Quiz', color: 'violet', question: { ...set, id: practice.questions[0]!.id } }] }),
        toolCall('step', 'add_items', { items: [{ kind: 'step', x: 0, y: 0, width: 300, height: 200, text: 'Step', color: 'ink' }] }),
      ] }
    })
    const { turn } = await json(await sendTurn(`${sessions}/${newId()}`, reader.cookie, 'Add a quiz for me', { session: { lectureId }, items: [] }))
    expect(turn.reply.explanation).toBe('I can explain instead.')
    expect(turn.reply.canvas?.shapes ?? []).toEqual([])
    const results = toolResults(modelProvider.lastChat().body.messages)
    expect(results.get('quiz').error).toBeTruthy()
    expect(results.get('step').error).toBeTruthy()
    const addItems = modelProvider.lastChat().body.tools!.find(tool => tool.function.name === 'add_items')!
    expect(JSON.stringify(addItems)).not.toMatch(/"(quiz|step)"/)
  })
})
