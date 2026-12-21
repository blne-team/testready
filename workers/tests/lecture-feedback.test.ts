import { describe, expect, it } from 'vitest'
import { lectureFeedbackLimits, newId, type LectureFeedback } from '@testready/shared'
import { call, expectStatus, json, manage } from './helpers/api'
import { exportedRecords } from './helpers/export'
import { signedIn } from './helpers/fixtures'
import { learningFixture } from './helpers/learning'

/**
 * A published staff lecture teaching the sample lesson (one page of three steps), whose audience the fixture's reader is
 * in, and a sender of feedback to it.
 */
async function feedbackFixture() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  const feedbackPath = `${fixture.lecturePath}/feedback`
  const send = (cookie: string, overrides: object = {}) =>
    call(feedbackPath, { cookie, method: 'POST', body: feedback(overrides) })
  return { ...fixture, feedbackPath, send }
}

const feedback = (overrides: object = {}) =>
  ({ id: newId(), kind: 'error', message: '  Table 13 shows the wrong row.  ', revision: 1, page: 1, step: 2, ...overrides })

describe('lecture feedback', () => {
  it('keeps what a learner who reads the lecture sends, once, for the owner alone and without who sent it', async () => {
    const { reader, peer, staff, send, learningId, lectureId } = await feedbackFixture()
    const first = newId()
    await expectStatus(send(reader.cookie, { id: first }), 204)
    // A retry of the same draft is kept once.
    await expectStatus(send(reader.cookie, { id: first }), 204)
    await expectStatus(send(reader.cookie, { kind: 'suggestion', message: 'More drawings.', step: 0 }), 204)

    // Only a learner who can read the published lecture sends feedback, at its published revision and a place in its lesson.
    await expectStatus(send(peer.cookie), 404)
    expect(await json(await send(reader.cookie, { revision: 0 }), 409)).toEqual({ error: 'lecture_changed' })
    for (const place of [{ page: 2 }, { step: 4 }]) await expectStatus(send(reader.cookie, place), 400)
    for (const body of [{ kind: 'praise' }, { message: '   ' }, { page: 0 }, { step: -1 }, { id: 'draft' },
      { message: 'x'.repeat(lectureFeedbackLimits.messageChars + 1) }, { user: reader.id }]) {
      await expectStatus(send(reader.cookie, body), 400)
    }

    const listed = (await json(await manage(staff.cookie, '/data/lecture-feedback'))).feedback as LectureFeedback[]
    const ours = listed.filter(item => item.lecture.id === lectureId)
    expect(ours).toEqual([
      expect.objectContaining({ kind: 'suggestion', message: 'More drawings.', revision: 1, page: 1, step: 0 }),
      { id: first, createdAt: expect.any(Number), kind: 'error', message: 'Table 13 shows the wrong row.', revision: 1, page: 1, step: 2,
        learning: { id: learningId, title: 'Foundations' }, lecture: { id: lectureId, title: 'Study and practise' } },
    ])
    await expectStatus(manage(reader.cookie, '/data/lecture-feedback'), 403)
    const manager = await signedIn('feedback-manager', { role: 'manager', permissions: ['content.read'] })
    await expectStatus(manage(manager.cookie, '/data/lecture-feedback'), 403)

    // The learner's own data export holds it; the peer's holds none.
    const exported = (await exportedRecords(reader.cookie)).filter(record => record.kind === 'lectureFeedback')
    expect(exported).toHaveLength(2)
    expect(exported).toContainEqual({ kind: 'lectureFeedback', id: first, lectureId, createdAt: ours[1]!.createdAt,
      feedback: { kind: 'error', message: 'Table 13 shows the wrong row.', revision: 1, page: 1, step: 2 } })
    expect((await exportedRecords(peer.cookie)).filter(record => record.kind === 'lectureFeedback')).toEqual([])
  })

  it('takes at most a day’s feedback from an account, and still answers why another lecture refuses it', async () => {
    const { reader, send, learningPath } = await feedbackFixture()
    for (let sent = 0; sent < lectureFeedbackLimits.perDay; sent++) {
      await expectStatus(send(reader.cookie, { message: `Note ${sent}` }), 204)
    }
    expect(await json(await send(reader.cookie), 429)).toEqual({ error: 'feedback_limit' })
    await expectStatus(call(`${learningPath}/lectures/${newId()}/feedback`, { cookie: reader.cookie, method: 'POST', body: feedback() }), 404)
    expect(await json(await send(reader.cookie, { revision: 0 }), 409)).toEqual({ error: 'lecture_changed' })
  })
})
