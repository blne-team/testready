// What the tutor, boards and the account export do with practice, kept from before organizations until those areas move.
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { itemText, itemView, learnerQuotaDefaults, newId, pageLimits, responseText, solutionText, type Item, type ItemResponse, type SavedAttempt } from '@testready/shared'
import { seedModelProfile } from './helpers/ai'
import { api, call, expectStatus, json } from './helpers/api'
import { userInput } from './helpers/completion'
import { exportedAttempts, exportPages } from './helpers/export'
import { attemptStart, choose, command, grant, owner, practising, publishedPractice, question, signedIn, sql, startAttempt, written } from './helpers/fixtures'
import { learningFixture } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'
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

/** A published set of `count` single-choice questions whose answer is B, and a learner who may practise it. */
async function practiceSet(count = 6) {
  const staff = await owner()
  const questions = Array.from({ length: count }, (_, index) => question(`Question ${index + 1}`))
  const { collection, slug } = await publishedPractice(staff.cookie, questions)
  const learner = await signedIn('modes-learner', { permissions: practising })
  const set = { slug, version: 1 }
  const start = (body: object = {}, id?: string) => attemptStart(learner.cookie, { ...set, ...body }, id)
  const listed = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
    .find((entry: { slug: string }) => entry.slug === slug)
  /** Answers the open attempt's current question with the option of `letter` and moves on; returns the attempt. */
  async function answer(path: string, attempt: SavedAttempt, letter: string, move = true) {
    if (attempt.currentQuestion?.state !== 'available') throw new Error('Expected current question')
    let next = (await json(await command(learner.cookie, path, attempt.revision,
      { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose(letter) }))).attempt as SavedAttempt
    if (move && next.position < next.questionCount - 1) {
      next = (await json(await command(learner.cookie, path, next.revision, { type: 'move', position: next.position + 1 }))).attempt
    }
    return next
  }
  return { staff, learner, collection, slug, questions, start, listed, answer }
}

describe('a learner\'s mistakes', () => {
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

describe('the account export', () => {
  it('exports a large attempt with long answers across pages within their bounds', async () => {
    // A set of six hundred questions, which one save request carries.
    const questionCount = 600
    const { learner, start } = await practiceSet(questionCount)
    const { attempt } = await json(await start().response)
    const response = written('界'.repeat(learnerQuotaDefaults.answerChars))
    await env.DB.prepare(`INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, answered_at)
      SELECT user_id, attempt_id, position, ?, 0, 0 FROM attempt_items WHERE user_id = ? AND attempt_id = ?`)
      .bind(JSON.stringify(response), learner.id, attempt.id).run()
    const { attempt: later } = await json(await start().response)

    const pages = await exportPages(learner.cookie)
    // Each page keeps within its records and, past its first record, its bytes.
    for (const { records } of pages) {
      expect(records.length).toBeLessThanOrEqual(pageLimits.exportRecords)
      const bytes = records.map(record => new TextEncoder().encode(JSON.stringify(record)).length)
      expect(bytes.slice(1).reduce((total, size) => total + size, bytes[0]!)).toBeLessThanOrEqual(pageLimits.exportBytes + bytes[0]!)
    }
    expect(pages.length).toBeGreaterThan(1)
    const attempts = await exportedAttempts(learner.cookie)
    expect(attempts.map(entry => entry.id)).toEqual([attempt.id, later.id])
    expect(attempts[0]!.answers).toHaveLength(questionCount)
    expect(attempts[0]!.answers.every(answer => JSON.stringify(answer.response) === JSON.stringify(response))).toBe(true)
    expect(attempts[1]!.answers).toEqual([])
  })
})
