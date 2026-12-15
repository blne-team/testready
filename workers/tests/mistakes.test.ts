import { applyCommand } from '../src/practice/attempts'
import { PracticeRepository } from '../src/practice/repository'
import { seedModelProfile } from './helpers/ai'
import { beforeAll, describe, expect, it } from 'vitest'
import { itemText, itemView, newId, responseText, solutionText, type Item, type ItemResponse } from '@testready/shared'
import { modelProvider } from './helpers/model-provider'
import { api, call, expectStatus, json } from './helpers/api'
import { userInput } from './helpers/completion'
import { choose, command, grant, scopeOf, signedIn, sql, startAttempt } from './helpers/fixtures'
import { learningFixture, prepareNarration } from './helpers/learning'
import { askTutor, scriptTool, turnReply } from './helpers/tutor'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

/**
 * A published learning whose lecture asks the sample lesson's question stop (`check`) and checks the practice set's first
 * question; the reader may practise, see answers and keep boards.
 */
async function mistakesFixture() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  await grant(fixture.reader.id, 'practice.view', 'practice.submit', 'practice.answers', 'learning.boards')
  const { reader, learningPath, lecturePath, practice } = fixture
  const set = { slug: practice.slug, version: 1 }
  const checkpoint = practice.questions[0]!
  const stop = fixture.lesson.pages[0]!.objects.find(object => object.id === 'check')!
  const lessonItem = (stop as Extract<typeof stop, { kind: 'question' }>).item
  return {
    ...fixture, set, checkpoint, lessonItem,
    /** Answers the lesson's question stop. */
    answerStop: async (letter: string, cookie = reader.cookie) =>
      (await json(await call(`${lecturePath}/answers`, { cookie, method: 'POST', body: { revision: 1, questionId: 'check', response: choose(letter) } }))).answer,
    /** Answers the checkpoint's question first in a new attempt at the whole practice set. */
    async answerInPractice(letter: string) {
      const { path } = await startAttempt(reader.cookie, set)
      return (await json(await command(reader.cookie, path, 0, { type: 'answer', questionId: checkpoint.id, response: choose(letter) }))).attempt
    },
    mistakes: async (cookie = reader.cookie) => (await json(await call(`${learningPath}/mistakes`, { cookie }))).mistakes,
    setMistakes: async () => (await json(await call(`${api}/catalog/sets`, { cookie: reader.cookie }))).sets
      .find((entry: { slug: string }) => entry.slug === practice.slug).mistakeCount,
  }
}

describe('a learner\'s mistakes', () => {
  it('stay open while the latest answer to an item is wrong, in a lesson or in practice, and close with a right one', async () => {
    const { lectureId, checkpoint, lessonItem, answerStop, answerInPractice, mistakes, setMistakes } = await mistakesFixture()
    const lecture = { id: lectureId, title: 'Study and practise' }
    expect(await mistakes()).toEqual([])
    expect(await setMistakes()).toBe(0)

    // A wrong answer to the lesson's question stop and one to the checkpoint's question, answered in plain practice.
    await answerStop('B')
    await answerInPractice('B')
    // One list, in syllabus order: the lesson's question, then its checkpoint's; each with its lecture, the learner's answer
    // and, with `practice.answers`, its key.
    expect(await mistakes()).toEqual([
      { lecture, source: 'lesson', question: { id: 'check', item: itemView(lessonItem) }, response: choose('B'), answeredAt: expect.any(Number), key: lessonItem },
      { lecture, source: 'checkpoint', question: { id: checkpoint.id, item: itemView(checkpoint.item) }, response: choose('B'), answeredAt: expect.any(Number), key: checkpoint.item },
    ])
    expect(await setMistakes()).toBe(1)

    // A right answer closes a mistake, in the lesson as in practice; a later wrong one opens it again.
    await answerStop('A')
    expect((await mistakes()).map((entry: { source: string }) => entry.source)).toEqual(['checkpoint'])
    await answerInPractice('A')
    expect(await mistakes()).toEqual([])
    expect(await setMistakes()).toBe(0)
    await answerInPractice('B')
    expect((await mistakes()).map((entry: { question: { id: string } }) => entry.question.id)).toEqual([checkpoint.id])
    expect(await setMistakes()).toBe(1)
  })

  it('keep each learner\'s own, withhold keys without the answers grant, and follow what the learner can still read', async () => {
    const { reader, peer, admit, author, lectureId, answerStop, mistakes, learningPath } = await mistakesFixture()
    await answerStop('B')
    await admit(peer)
    expect(await mistakes(peer.cookie)).toEqual([])
    // A learning out of the learner's reach is not found, as on every other learning route.
    const outsider = await signedIn('mistakes-outsider', { permissions: ['learning.view'] })
    expect(await json(await call(`${learningPath}/mistakes`, { cookie: outsider.cookie }), 404)).toEqual({ error: 'not_found' })
    expect((await call(`${api}/learning/learnings/${newId()}/mistakes`, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(`${learningPath}/mistakes`, { cookie: (await signedIn('mistakes-no-learning')).cookie })).status).toBe(403)

    // Without `practice.answers` a mistake is only wrong: it has no key.
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.answers'", reader.id)
    expect(await mistakes()).toEqual([expect.objectContaining({ source: 'lesson', key: null })])
    // A withdrawn lecture leaves the list until it is published again.
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect(await mistakes()).toEqual([])
    await prepareNarration(author, lectureId)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect(await mistakes()).toHaveLength(1)
  })

  it('are practised as one attempt that mixes lessons\' and practice sets\' questions', async () => {
    const { reader, peer, admit, learningId, lectureId, checkpoint, lessonItem, answerStop, answerInPractice, mistakes, lecturePath } = await mistakesFixture()
    const practise = (id = newId(), cookie = reader.cookie, learning = learningId) =>
      ({ id, path: `${api}/practice/attempts/${id}`, response: call(`${api}/practice/attempts/${id}`, { cookie, method: 'PUT', body: { learningId: learning, mode: 'mistakes' } }) })
    expect(await json(await practise().response, 409)).toEqual({ error: 'no_mistakes' })
    await answerStop('B')
    await answerInPractice('B')

    const { id, path, response } = practise()
    const { attempt } = await json(await response)
    expect(attempt).toMatchObject({
      mode: 'mistakes', set: null, learning: { id: learningId }, exam: null, title: 'Foundations', questionCount: 2, position: 0,
      currentQuestion: { position: 0, question: { id: 'check', item: itemView(lessonItem) }, lecture: { id: lectureId, title: 'Study and practise' }, response: null, feedback: null },
    })
    expect(JSON.stringify(attempt)).not.toContain('"correct":true')
    // A replay returns the attempt; another learner, or a learning out of reach, starts nothing.
    expect((await json(await call(path, { cookie: reader.cookie, method: 'PUT', body: { learningId, mode: 'mistakes' } }))).attempt.id).toBe(id)
    expect(await json(await call(path, { cookie: reader.cookie, method: 'PUT', body: { slug: checkpoint.id, version: 1 } }), 409)).toEqual({ error: 'attempt_conflict' })
    await admit(peer)
    await grant(peer.id, 'practice.view', 'practice.submit')
    expect(await json(await practise(newId(), peer.cookie).response, 409)).toEqual({ error: 'no_mistakes' })
    expect(await json(await practise(newId(), reader.cookie, newId()).response, 404)).toEqual({ error: 'attempt_not_found' })

    // Each question is graded by the one engine, its key shown with the answers grant; a right answer closes its mistake.
    let saved = (await json(await command(reader.cookie, path, 0, { type: 'answer', questionId: 'check', response: choose('A') }))).attempt
    expect(saved.currentQuestion.feedback).toEqual({ correct: true, key: lessonItem })
    expect(await mistakes()).toEqual([expect.objectContaining({ source: 'checkpoint' })])
    saved = (await json(await command(reader.cookie, path, saved.revision, { type: 'move', position: 1 }))).attempt
    expect(saved.currentQuestion).toMatchObject({ question: { id: checkpoint.id }, lecture: null })
    saved = (await json(await command(reader.cookie, path, saved.revision, { type: 'answer', questionId: checkpoint.id, response: choose('B') }))).attempt
    expect(saved.currentQuestion.feedback).toMatchObject({ correct: false })
    const finished = (await json(await command(reader.cookie, path, saved.revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1 })
    expect(await mistakes()).toEqual([expect.objectContaining({ source: 'checkpoint', question: expect.objectContaining({ id: checkpoint.id }) })])

    // The attempt is in the learner's practice history; the lesson's own progress comes from the lesson alone.
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: reader.cookie }))).attempts
    expect(history).toContainEqual(expect.objectContaining({ id, mode: 'mistakes', learning: { id: learningId }, title: 'Foundations', canOpen: true }))
    expect(history.every((entry: { mode: string }) => entry.mode !== 'lesson')).toBe(true)
    expect(await json(await call(lecturePath, { cookie: reader.cookie }))).toMatchObject({ step: null, lesson: { answers: {} } })
  })

  it('preserves the slot when its lecture is withdrawn and guards an answer after grading', async () => {
    const { reader, learningId, author, lectureId, answerStop, answerInPractice } = await mistakesFixture()
    await answerStop('B')
    await answerInPractice('B')
    const start = async () => {
      const id = newId()
      const path = `${api}/practice/attempts/${id}`
      await expectStatus(call(path, { cookie: reader.cookie, method: 'PUT', body: { learningId, mode: 'mistakes' } }), 200)
      return { id, path }
    }
    const answered = await start()
    await expectStatus(command(reader.cookie, answered.path, 0, { type: 'answer', questionId: 'check', response: choose('B') }), 200)
    await expectStatus(command(reader.cookie, answered.path, 1, { type: 'finish' }), 200)
    const { id, path } = await start()
    const repository = new PracticeRepository(scopeOf(reader))
    const result = await applyCommand({
      load: repository.load.bind(repository), receipt: repository.receipt.bind(repository),
      gradingKey: repository.gradingKey.bind(repository),
      commit: async (...args) => {
        await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
        return repository.commit(...args)
      },
    }, id, { expectedRevision: 0, mutationId: newId(), action: { type: 'answer', questionId: 'check', response: choose('A') } },
    () => { throw new Error('unexpected grading') })
    expect(result).toMatchObject({ status: 409, attempt: { revision: 0, answered: 0, currentQuestion: { state: 'unavailable', position: 0 } } })
    expect((await json(await call(path, { cookie: reader.cookie }))).attempt.currentQuestion).toEqual({ state: 'unavailable', position: 0 })
    expect((await json(await call(`${answered.path}/review`, { cookie: reader.cookie }))).questions).toEqual([{ state: 'unavailable', position: 0 }])
    const { attempt } = await json(await command(reader.cookie, path, 0, { type: 'move', position: 1 }))
    expect(attempt.currentQuestion).toMatchObject({ state: 'available', position: 1 })
  })

  it('are what the tutor reviews: the open ones across lessons and practice sets, most recent first', async () => {
    const { reader, learningId, practice, set, lessonItem, answerStop, answerInPractice } = await mistakesFixture()
    const review = async (question: string) => {
      let mistakes: unknown
      scriptTool(request => userInput(request).question === question, 'review_my_mistakes', {}, result => {
        mistakes = result.mistakes
        return { content: 'Reviewed.' }
      })
      expect((await turnReply(askTutor(reader.cookie, { kind: 'learning', place: { learningId }, question }))).explanation).toBe('Reviewed.')
      return mistakes
    }
    // A miss in the lesson, the checkpoint's question missed in practice, then in a later attempt answered right before a
    // miss on another question of the set.
    await answerStop('B')
    await answerInPractice('B')
    const later = practice.questions[2]!
    const { path } = await startAttempt(reader.cookie, set)
    let revision = 0
    for (const [position, response] of [choose('A'), choose('AC'), choose('A')].entries()) {
      revision = (await json(await command(reader.cookie, path, revision, { type: 'answer', questionId: practice.questions[position]!.id, response }))).attempt.revision
      if (position < 2) revision = (await json(await command(reader.cookie, path, revision, { type: 'move', position: position + 1 }))).attempt.revision
    }

    // The corrected mistake is gone; the open ones come most recent first, each naming where it is from. A practice set
    // question carries its key with the answers grant; a lesson question never does, as the learner has not answered it
    // correctly.
    const practiceMiss = { practiceSet: 'Practice set', question: itemText(itemView(later.item)), learnerAnswer: responseText(itemView(later.item), choose('A')) }
    const lessonMiss = {
      lecture: 'Study and practise', answered: false, question: itemText(itemView(lessonItem)), learnerAnswer: responseText(itemView(lessonItem), choose('B')),
    }
    expect(await review('What should I review?')).toEqual([{ ...practiceMiss, correctAnswer: solutionText(later.item) }, lessonMiss])
    // Without the answers grant, no key goes to the tutor.
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.answers'", reader.id)
    expect(await review('And without the answers?')).toEqual([practiceMiss, lessonMiss])
  })

  it('lay out on a Mistake board as they are when it is made', async () => {
    const { reader, learningPath, learningId, checkpoint, lessonItem, answerStop, answerInPractice } = await mistakesFixture()
    const sources = { lesson: 'Lesson question', checkpoint: 'Checkpoint question' }
    const makeBoard = (id = newId(), cookie = reader.cookie, learning = learningPath, body: object = { title: 'My mistakes', sources }) =>
      call(`${learning}/boards/${id}/mistakes`, { cookie, method: 'PUT', body })
    expect((await makeBoard(newId(), reader.cookie, learningPath, { title: 'My mistakes' })).status).toBe(400)
    expect((await makeBoard(newId(), reader.cookie, learningPath, { title: 'My mistakes', sources: { ...sources, lesson: 'x'.repeat(81) } })).status).toBe(400)
    expect(await json(await makeBoard(), 409)).toEqual({ error: 'no_mistakes' })
    await answerStop('B')
    await answerInPractice('B')

    const boardId = newId()
    const created = (await json(await makeBoard(boardId))).board
    expect(created).toEqual({ id: boardId, title: 'My mistakes', goal: '', detailsRevision: 0 })
    // A replay answers the same board; another id makes another board.
    expect((await json(await makeBoard(boardId))).board).toEqual(created)
    const { details, content } = await json(await call(`${learningPath}/boards/${boardId}`, { cookie: reader.cookie }))
    expect(details).toMatchObject({ learningId, lectureId: null, mistakes: true })
    // One row per mistake: the question under where it is from (its source's label and its lecture, as Records names it)
    // and the learner's answer. Even with the answers grant a board holds no key: keys are read where the grant is
    // checked as they are read (Records, the tutor's mistakes tool), and a lesson question's never reaches the tutor.
    const cards = (source: string, item: Item, response: ItemResponse) => [
      ['note', 'ink', `${source} · Study and practise\n\n${itemText(itemView(item))}`], ['note', 'yellow', responseText(itemView(item), response)],
    ]
    expect(content.items.map((item: { kind: string; color: string; text: string }) => [item.kind, item.color, item.text])).toEqual([
      ['text', 'ink', '## My mistakes'], ...cards(sources.lesson, lessonItem, choose('B')), ...cards(sources.checkpoint, checkpoint.item, choose('B')),
    ])
    const keyTexts = [lessonItem.explanation!, ...lessonItem.interaction.kind === 'choice' ? lessonItem.interaction.options.flatMap(option => option.feedback ?? []) : []]
    expect(keyTexts.some(text => JSON.stringify(content.items).includes(text))).toBe(false)
    // The tutor reads the board as the learner sees it, so no key reaches it through the board.
    const place = { learningId, boardId }
    await turnReply(askTutor(reader.cookie, { kind: 'learning', place, question: 'Which of these should I start with?', board: { pageSpots: [], selection: [] } }))
    const sent = JSON.stringify(modelProvider.lastChat().body)
    expect(sent).toContain(itemView(lessonItem).prompt)
    expect(keyTexts.some(text => sent.includes(text))).toBe(false)

    // Mistakes closed later leave the board as it was: it is the learner's own to work on.
    await answerStop('A')
    expect((await json(await call(`${learningPath}/boards/${boardId}/items`, { cookie: reader.cookie }))).content.items).toHaveLength(5)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.boards.map((board: { id: string }) => board.id)).toEqual([boardId])

    // Withdrawing the answers grant leaves no key behind: the board never held one, and Records stops showing it.
    const board = async () => (await json(await call(`${learningPath}/boards/${boardId}`, { cookie: reader.cookie }))).content.items
    const kept = await board()
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.answers'", reader.id)
    expect(await board()).toEqual(kept)
    expect((await json(await call(`${learningPath}/mistakes`, { cookie: reader.cookie }))).mistakes)
      .toEqual([expect.objectContaining({ source: 'checkpoint', key: null })])

    // Boards need their grant, and the learning must be the learner's to read.
    expect((await makeBoard(newId(), (await signedIn('mistakes-no-boards', { permissions: ['learning.view'] })).cookie)).status).toBe(403)
    expect((await makeBoard(newId(), reader.cookie, `${api}/learning/learnings/${newId()}`)).status).toBe(404)
  })
})
