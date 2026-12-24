import { itemView, newId, type LearnerHome, type LessonObject } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { lectureFixture } from './helpers/authoring'
import { choose, count, sql } from './helpers/fixtures'
import { lessonSave, sampleLesson } from './helpers/lessons'
import type { TestMember } from './helpers/organizations'
import { choices, practising, publishExam, publishSet, shown } from './helpers/practice'

const lessonItem = (sampleLesson().pages[0]!.objects.find(object => object.id === 'check') as Extract<LessonObject, { kind: 'question' }>).item
const paths = (learning: string, lecture: string) => `/learnings/${learning}/lectures/${lecture}`

/** A published lecture whose lesson asks `check`, with a checkpoint of two of a practice set's four questions, the third before the first. */
async function checkpointFixture() {
  const fixture = await lectureFixture()
  const { org, collection, author, learning, lecture, lectureDetails, publish } = fixture
  const questions = choices(4)
  const set = await publishSet(org, collection, questions, { title: 'Windings' })
  const practice = { setId: set, version: 1, questionIds: [questions[2]!.id, questions[0]!.id] }
  await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, practice, revision: 1 }), 200)
  await fixture.publishAll(2)
  const learner = await org.member('Alice', 'learner')
  return {
    ...fixture, set, questions, practice, learner, alice: practising(org, learner), missed: { kind: 'mistakes' as const, learningId: learning }, checkpoint: { kind: 'checkpoint' as const, lectureId: lecture },
    answerStop: async (letter: string, who: TestMember = learner, revision = 2) => expectStatus(org.call(who, `${paths(learning, lecture)}/answers`, 'POST', { revision, questionId: 'check', response: choose(letter) }), 200),
    home: async (who: TestMember = learner): Promise<LearnerHome> => json(await org.call(who, `/home?today=${Date.now()}`)),
    /** Publishes another lecture of the module, with `details`. */
    async addPublished(title: string, details: object) {
      const id = await fixture.addLecture(title, details)
      await expectStatus(author(`/lectures/${id}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
      await expectStatus(publish(['lecture', id, 1]), 200)
      return id
    },
  }
}

describe('a lecture\'s checkpoint', () => {
  it('asks its own questions, in its author\'s order, at the release the lecture keeps', async () => {
    const { org, collection, learning, lecture, set, questions, learner, alice, checkpoint } = await checkpointFixture()
    expect((await json(await org.call(learner, paths(learning, lecture)))).lecture.practice).toEqual({ setId: set, version: 1, title: 'Windings' })
    // A newer release changes nothing for the lecture until its author chooses it.
    await publishSet(org, collection, questions.map(entry => ({ ...entry, item: { ...entry.item, prompt: `New: ${entry.item.prompt}` } })), { id: set, title: 'Windings', revision: 0 })
    let attempt = await alice.start(checkpoint)
    expect(attempt).toMatchObject({ title: 'Windings', questionCount: 2, source: { kind: 'checkpoint', set: { setId: set, version: 1 }, lecture: { id: lecture, title: 'Study and practise', learning: { id: learning, title: 'Foundations', course: { id: collection, title: 'Physics' }, alone: true } } }, currentQuestion: { question: { id: questions[2]!.id, item: { prompt: 'Question 3' } } } })
    attempt = await alice.move(await alice.answer(attempt, 'B'), 1)
    expect(shown(attempt.currentQuestion).question.id).toBe(questions[0]!.id)
    await alice.finish(attempt)
    expect((await json(await org.call(learner, `/learnings/${learning}`))).learning.attempts).toEqual([{ id: attempt.id, lectureId: lecture, status: 'completed', questionCount: 2, answered: 1, correct: 1, updatedAt: expect.any(Number) }])
    // It is not an attempt at the whole set, which Practice still offers to begin.
    expect((await alice.sets())[0]!.running).toBeNull()
  })

  it('opens with its lecture and its set, and stays in the history without them', async () => {
    const { org, author, lecture, lectureDetails, module, publish, set, alice, checkpoint, learning } = await checkpointFixture()
    const attempt = await alice.start(checkpoint)
    // One who studies the learning and may not practise finds no checkpoint, and cannot start it.
    const reader = await org.member('Reader')
    await org.give(reader.id, 'preview-reader', module)
    expect((await json(await org.call(reader, paths(learning, lecture)))).lecture.practice).toBeNull()
    await expectStatus(practising(org, reader).tryStart(checkpoint), 404)
    const practiser = await org.member('Practiser')
    await org.give(practiser.id, 'practice-learner', set)
    await expectStatus(practising(org, practiser).tryStart(checkpoint), 404)

    await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, practice: null, revision: 2 }), 200)
    await expectStatus(publish(['lecture', lecture, 3]), 200)
    await expectStatus(alice.tryStart(checkpoint), 404)
    await expectStatus(author(`/lectures/${lecture}/publication`, 'DELETE'), 200)
    expect((await json(await alice.read(attempt.id))).attempt.source).toMatchObject({ kind: 'checkpoint', lecture: null })
  })
})

describe('mistakes in a learning', () => {
  it('are its lessons\' and checkpoints\' questions whose latest answer is wrong, in syllabus order', async () => {
    const { org, learning, lecture, set, questions, practice, alice, answerStop, addPublished } = await checkpointFixture()
    expect(await alice.mistakes(learning)).toEqual([])
    const whole = () => alice.start({ kind: 'set', setId: set, mode: 'sequential' })
    await answerStop('B')
    // Wrong wherever it was asked: this was practising the whole set. A question no checkpoint asks is the set's alone.
    await alice.answer(await alice.move(await alice.answer(await whole(), 'A'), 1), 'A')
    const from = { id: lecture, title: 'Study and practise' }
    const lessonMistake = { lecture: from, source: 'lesson', question: { id: 'check', item: itemView(lessonItem) }, response: choose('B'), answeredAt: expect.any(Number), key: lessonItem }
    const setMistake = { lecture: from, source: 'checkpoint', question: { id: questions[0]!.id, item: itemView(questions[0]!.item) }, response: choose('A'), answeredAt: expect.any(Number), key: questions[0]!.item }
    expect(await alice.mistakes(learning)).toEqual([lessonMistake, setMistake])
    // Another lecture's checkpoint asks the same question: it is one mistake still.
    await addPublished('Later', { practice })
    expect(await alice.mistakes(learning)).toEqual([lessonMistake, setMistake])

    await answerStop('A')
    expect(await alice.mistakes(learning)).toEqual([setMistake])
    await alice.answer(await whole(), 'B')
    expect(await alice.mistakes(learning)).toEqual([])
    const bob = await org.member('Bob', 'learner')
    expect(await practising(org, bob).mistakes(learning)).toEqual([])
    await expectStatus(org.call(await org.member('Stranger'), `/learnings/${learning}/mistakes`), 404)
  })

  it('come a page at a time, each once', async () => {
    const { org, learning, learner, lecture, lectureDetails, author, publish, collection, alice } = await checkpointFixture()
    const many = choices(60, 'Many')
    const set = await publishSet(org, collection, many, { title: 'Many' })
    await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, practice: { setId: set, version: 1, questionIds: many.map(entry => entry.id) }, revision: 2 }), 200)
    await expectStatus(publish(['lecture', lecture, 3]), 200)
    const { id } = await alice.start({ kind: 'checkpoint', lectureId: lecture })
    await sql(`INSERT INTO attempt_answers (organization_id, member_id, attempt_id, position, response, correct, answered_at)
      SELECT organization_id, member_id, attempt_id, position, '{"kind":"choice","selected":["a"]}', 0, 0 FROM attempt_items WHERE attempt_id = ?`, id)
    const first = await json(await org.call(learner, `/learnings/${learning}/mistakes`))
    const second = await json(await org.call(learner, `/learnings/${learning}/mistakes?cursor=${encodeURIComponent(first.nextCursor)}`))
    expect([...first.items, ...second.items].map((entry: { question: { id: string } }) => entry.question.id)).toEqual(many.map(entry => entry.id))
    expect([second.items.length > 0, second.nextCursor]).toEqual([true, null])
    expect(await alice.start({ kind: 'mistakes', learningId: learning })).toMatchObject({ questionCount: 60 })
    expect(await alice.start({ kind: 'mistakes', learningId: learning, count: 10 })).toMatchObject({ questionCount: 10 })
  })

  it('are practised as one attempt, each by its own access', async () => {
    const { org, author, learning, module, lecture, set, questions, learner, alice, missed, answerStop, checkpoint } = await checkpointFixture()
    expect(await json(await alice.tryStart(missed), 409)).toEqual({ error: 'no_mistakes' })
    await expectStatus(alice.tryStart({ ...missed, learningId: newId() }), 404)
    await answerStop('B')
    await alice.answer(await alice.move(await alice.start(checkpoint), 1), 'A')
    let attempt = await alice.start(missed)
    expect(attempt).toMatchObject({
      title: 'Foundations', source: { kind: 'mistakes', learning: { id: learning, title: 'Foundations' } }, questionCount: 2,
      currentQuestion: { question: { id: 'check', item: itemView(lessonItem) }, lecture: { id: lecture, title: 'Study and practise' }, response: null, feedback: null },
    })
    attempt = await alice.answer(attempt, 'A')
    expect(shown(attempt.currentQuestion).feedback).toEqual({ correct: true, key: lessonItem })
    expect((await alice.mistakes(learning)).map(entry => entry.source)).toEqual(['checkpoint'])
    // Only the lesson moves a learner's place in it.
    expect(await json(await org.call(learner, paths(learning, lecture)))).toMatchObject({ step: null, lesson: { answers: {} } })

    // Without the set, its question keeps its place and shows nothing; the lesson's is still open.
    await sql("DELETE FROM role_assignments WHERE principal_id = ? AND role_id = 'learner'", learner.id)
    await org.give(learner.id, 'preview-reader', module)
    attempt = await alice.move(attempt, 1)
    expect(attempt).toMatchObject({ currentQuestion: { state: 'unavailable', position: 1 }, can: { answer: false } })
    expect(JSON.stringify(attempt)).not.toContain(questions[0]!.id)
    await expectStatus(alice.send(attempt.id, attempt.revision, { type: 'answer', questionId: questions[0]!.id, response: choose('B') }), 403)
    // The key of a lesson's question takes the learner's leave to see answers too.
    expect(shown((await alice.move(attempt, 0)).currentQuestion).feedback).toEqual({ correct: true, key: null })
    await org.give(learner.id, 'learner', set)
    expect((await json(await alice.read(attempt.id))).attempt.can.answer).toBe(true)

    // A lecture published again asks its question anew, so the old one closes; withdrawn, it goes from the list.
    await answerStop('B')
    await expectStatus(author(`/lectures/${lecture}/publication`, 'DELETE'), 200)
    expect((await json(await alice.read(attempt.id))).attempt.currentQuestion).toEqual({ state: 'unavailable', position: 0 })
    expect((await org.call(learner, `/learnings/${learning}/mistakes`)).status).toBe(200)
    expect(await alice.mistakes(learning)).toEqual([])
  })
})

describe('Home', () => {
  it('names what waits: an exam under way, exams to take, and where the latest mistakes are', async () => {
    const { org, collection, learning, set, learner, alice, home, answerStop } = await checkpointFixture()
    expect((await home()).waiting).toEqual({ exam: null, exams: [], mistakes: [] })
    const exam = await publishExam(org, collection, [{ setId: set, count: 2 }])
    // An exam waits once its course is on the member's Home.
    expect((await home()).waiting.exams).toEqual([])
    await expectStatus(org.call(learner, `/courses/${collection}/home`, 'PUT', { shown: true }), 200)
    expect((await home()).waiting.exams).toEqual([{ id: exam, title: 'Mock exam', minutes: 30, questionCount: 2 }])
    const running = await alice.start({ kind: 'exam', examId: exam, revision: 0 })
    expect((await home()).waiting).toMatchObject({ exam: { id: exam, title: 'Mock exam', attemptId: running.id, remainingMs: expect.any(Number) }, exams: [] })
    await alice.finish(running)
    expect((await home()).waiting).toMatchObject({ exam: null, exams: [] })

    // A question the learning's checkpoint asks waits in the learning; one only the set asks, in the set.
    await answerStop('B')
    const attempt = await alice.answer(await alice.start({ kind: 'set', setId: set, mode: 'sequential' }), 'A')
    expect((await home()).waiting.mistakes).toEqual([{ place: { kind: 'learning', id: learning, title: 'Foundations' }, count: 2 }])
    await alice.answer(await alice.move(attempt, 1), 'A')
    expect((await home()).waiting.mistakes).toEqual([{ place: { kind: 'set', id: set, title: 'Windings' }, count: 2 }, { place: { kind: 'learning', id: learning, title: 'Foundations' }, count: 2 }])
    expect((await alice.start({ kind: 'set', setId: set, mode: 'mistakes' })).questionCount).toBe(2)
    expect((await alice.start({ kind: 'mistakes', learningId: learning })).questionCount).toBe(2)
    expect((await json(await org.call(learner, `/learnings/${learning}`))).learning.mistakes).toBe(2)
    expect((await home(await org.member('Bob', 'learner'))).waiting.mistakes).toEqual([])
    await org.open(collection, false)
    expect((await home()).waiting).toEqual({ exam: null, exams: [], mistakes: [] })
    expect(await count('SELECT COUNT(*) AS count FROM attempts WHERE title IS NULL')).toBe(0)
  })
})
