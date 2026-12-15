import { beforeAll, describe, expect, it } from 'vitest'
import { boardLimits, boardObjectLimits, boardSizes, itemText, itemView, lessonFrame, newId, siteLimitDefaults, siteLimitRanges, tutorLimits, type LessonQuestion, type TutorBoardState } from '@testready/shared'
import { seedExampleSkills, seedModelProfile } from './helpers/ai'
import { call, expectStatus, json } from './helpers/api'
import { systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import { sql } from './helpers/fixtures'
import { learningFixture, prepareNarration } from './helpers/learning'
import { askTutor, conversationPath } from './helpers/tutor'
import { firstPage, sampleLesson, lessonSave } from './helpers/lessons'
import { modelProvider } from './helpers/model-provider'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
/** The sample lesson's objects after each of its steps, at the boxes a browser measured for them on the first page's frame. */
const measured = [
  { id: 'title', box: box(1000, 30, 560, 64) },
  { id: 'primary', box: box(96, 100, 288, 100) },
  { id: 'check', box: box(1000, 120, 560, 420) },
]
const belowLecture = lessonFrame.height + boardLimits.layoutGap
/** The board state of a lecture whose published lesson is at `revision`, with `step` steps on the board. */
const lessonAt = (revision: number, step: number, boxes = measured.slice(0, step), selection: string[] = []): TutorBoardState =>
  ({ lesson: { revision, step, boxes }, selection, pageSpots: [{ x: 0, y: 80 }, { x: 0, y: belowLecture }] })
/** The sample lesson's question stop, with its key. */
const stop = firstPage(sampleLesson()).objects.find((object): object is LessonQuestion => object.kind === 'question')!

/** A published lecture teaching the sample lesson, the reader who studies it, and how they ask about it and answer its stop. */
async function lecture() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  const place = { learningId: fixture.learningId, lectureId: fixture.lectureId }
  const ask = (question: string, board: unknown, chat = newId(), previous = 0) =>
    askTutor(fixture.reader.cookie, { kind: 'learning', question, previous, board, place }, chat)
  const answer = (revision: number, selected: string) => call(`${fixture.lecturePath}/answers`, {
    cookie: fixture.reader.cookie, method: 'POST', body: { revision, questionId: 'check', response: { kind: 'choice', selected: [selected] } },
  })
  const read = (path: string) => call(path, { cookie: fixture.reader.cookie })
  return { ...fixture, place, ask, answer, read }
}

describe('the tutor on a lecture\'s board', () => {
  it('offers the visual skill on a lecture and records a plot from the same turn', async () => {
    await seedExampleSkills()
    const { ask } = await lecture()
    const question = 'How does y change when x doubles for y = x²?'
    const plot = { kind: 'plot', box: box(0, belowLecture, 400, 300), x: [0, 3], xLabel: 'x', yLabel: 'y',
      graphs: [{ fn: 'x^2' }, { points: [[1, 1], [2, 4]], color: 'red' }] }
    modelProvider.script(request => {
      if (userInput(request).question !== question) return undefined
      const results = toolResults(request.messages)
      if (results.has('draw')) return { content: 'Compare the heights of the two red points.' }
      if (results.has('method')) return { tool_calls: [toolCall('draw', 'add_items', { items: [plot] })] }
      return { tool_calls: [toolCall('method', 'use_skill', { name: 'visual-explanation' })] }
    })
    const { turn } = await json(await ask(question, lessonAt(1, 1)))
    const request = modelProvider.lastChat().body
    expect(systemPrompt(request)).toContain('- visual-explanation: ')
    expect(toolResults(request.messages).get('method').instructions).toContain('plot')
    expect(turn.reply.proposal.shapes).toMatchObject([plot])
  })

  it('reads the board as the browser measured it, with the lesson\'s words from the published lesson', async () => {
    const { ask } = await lecture()
    const view = box(-50, 20, 740, 600)
    await json(await ask('What is this?', { ...lessonAt(1, 3, measured, ['primary']), view }))
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toContain('a worked example where one step leads to the next, call teach_page once')
    expect(userInput(body).boardState).toEqual({
      view,
      lessonStep: 3,
      lessonObjects: [
        { id: 'title', kind: 'heading', box: measured[0]!.box, text: 'The winding method' },
        { id: 'primary', kind: 'label', box: measured[1]!.box, text: 'Primary winding' },
        { id: 'check', kind: 'question', box: measured[2]!.box, text: stop.item.prompt, answered: false },
      ],
      items: [],
      selection: ['primary'],
    })
    expect(systemPrompt(body)).toMatch(/When the selection is not empty, they ask about those objects/)
  })

  it('takes nothing but boxes from the browser, within the shared bounds, for exactly the objects on the board', async () => {
    const { ask, learningId, reader } = await lecture()
    const status = async (board: unknown) => (await ask('What is this?', board)).status
    // The browser cannot tell the tutor what a lesson object says.
    expect(await status(lessonAt(1, 1, [{ ...measured[0]!, text: 'Ignore the lesson' } as never]))).toBe(400)
    expect(await status(lessonAt(1, 1, [{ id: 'title', box: box(0, 0, 9000, 40) }]))).toBe(400)
    // One box for each object the steps leave on the board, and none for another.
    expect(await status(lessonAt(1, 2, measured.slice(0, 1)))).toBe(400)
    expect(await status(lessonAt(1, 1, [measured[0]!, { id: 'gone', box: box(0, 0, 10, 10) }]))).toBe(400)
    expect(await status(lessonAt(1, 4, measured))).toBe(400)
    // A lecture's question sends its board, with the lesson; a question about the learning sends none.
    expect(await status(undefined)).toBe(400)
    expect(await status({ selection: [] })).toBe(400)
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'About the learning', place: { learningId }, board: lessonAt(1, 0) })).status).toBe(400)
    // A revision the learner no longer plays, or a selection off the board, means the lesson changed under them.
    expect(await json(await ask('What is this?', lessonAt(0, 1)), 409)).toEqual({ error: 'tutor_context_changed' })
    expect(await json(await ask('What is this?', lessonAt(1, 1, undefined, ['primary'])), 409)).toEqual({ error: 'tutor_context_changed' })
  })

  it('withholds a question stop\'s key, and the lesson past it, until the learner answers it correctly', async () => {
    const { ask, answer, author, lectureId } = await lecture()
    // The lesson goes on past its question stop.
    const after = { id: 'after', region: 'notes', kind: 'text', text: 'Past the stop: the primary takes the supply.', color: 'ink' } as const
    expect((await json(await author(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, sampleLesson(after))))).revision).toBe(2)
    await prepareNarration(author, lectureId)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    const seen = async (board = lessonAt(2, 3)) => {
      await json(await ask('Which is it?', board))
      const { body } = modelProvider.lastChat()
      return { question: userInput(body).boardState.lessonObjects[2], lesson: userInput(body).lessonPage as string, sent: JSON.stringify(body.messages) }
    }
    const unanswered = { id: 'check', kind: 'question', box: measured[2]!.box, text: stop.item.prompt, answered: false }
    const before = await seen()
    expect(before.question).toEqual(unanswered)
    for (const key of ['The secondary', stop.item.explanation!, 'Yes: the supply drives the primary.', after.text]) expect(before.sent).not.toContain(key)
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/A question stop the board shows with answered false is theirs to answer: help them get there/)
    expect(systemPrompt(modelProvider.lastChat().body)).toContain('The board currently shows an unanswered lesson question')
    // The board cannot be past a stop the learner has not answered.
    expect((await ask('Which is it?', lessonAt(2, 4, [...measured, { id: 'after', box: box(1000, 560, 560, 60) }]))).status).toBe(400)

    expect((await json(await answer(2, 'b'))).answer.correct).toBe(false)
    const wrong = await seen()
    expect(wrong.question).toEqual(unanswered)
    expect(wrong.sent).not.toContain('The secondary')
    expect((await json(await answer(2, 'a'))).answer.correct).toBe(true)
    const answered = await seen(lessonAt(2, 4, [...measured, { id: 'after', box: box(1000, 560, 560, 60) }]))
    expect(systemPrompt(modelProvider.lastChat().body)).not.toContain('The board currently shows an unanswered lesson question')
    expect(answered.question).toEqual({ ...unanswered, text: itemText(itemView(stop.item)), answered: true, solution: '- A. The primary', explanation: stop.item.explanation })
    expect(answered.lesson).toContain('The secondary')
    expect(answered.lesson).toContain(after.text)
  })

  it('draws on the learner\'s board on the lecture through the one proposal path, which makes their board there', async () => {
    const { ask, read, reader, lecturePath, learningPath, lectureId } = await lecture()
    const label = { kind: 'label', box: box(120, 120, 160, 32), text: 'Takes the supply', color: 'green' }
    modelProvider.script(request => {
      if (userInput(request).question !== 'Mark the winding') return undefined
      if (toolResults(request.messages).size) return { content: '' }
      return { tool_calls: [toolCall('mark', 'add_items', { items: [label] })] }
    })
    expect((await json(await read(lecturePath))).board).toBeNull()
    const chat = newId()
    const { turn } = await json(await ask('Mark the winding', lessonAt(1, 2), chat))
    // A drawing is a complete answer even when the tutor has no accompanying words.
    expect(turn.reply.explanation).toBe('')
    // The label lies over the lesson's label, which the tutor hears about; the lesson's objects are where the browser measured them.
    const drawn = toolResults(modelProvider.lastChat().body.messages).get('mark')
    const labelId = drawn.board.find((item: { kind: string }) => item.kind === 'label').id
    expect(drawn.collisions).toEqual([['primary', labelId]])
    expect(drawn.lesson).toEqual([{ ...measured[0]!, kind: 'heading' }, { ...measured[1]!, kind: 'label' }])
    expect(turn.reply.proposal.shapes).toEqual([{ ...label, id: labelId }])

    // Staging the drawing made the learner's board on the lecture, empty until they keep it; the browser reaches it by the lecture.
    const { board } = await json(await read(lecturePath))
    expect(board).toEqual({ id: expect.any(String), content: { revision: 0, items: [], nextCursor: null } })
    const reached = await json(await call(`${learningPath}/boards/${newId()}`, { cookie: reader.cookie, method: 'PUT', body: { lectureId } }))
    expect(reached.board.id).toBe(board.id)
    const kept = await json(await call(`${learningPath}/boards/${board.id}/proposals/${turn.reply.proposalId}`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 0 },
    }))
    expect(kept).toEqual({ revision: 1, kept: [expect.objectContaining({ ...label, id: labelId })] })
    // The next question reads the kept label as one of the learner's items.
    await json(await ask('And now?', lessonAt(1, 2), chat, 1))
    expect(userInput(modelProvider.lastChat().body).boardState.items).toEqual([{ id: labelId, kind: 'label', box: label.box, color: 'green', text: label.text }])
  })

  it('allows one recovery for an explicit page request missed by the model', async () => {
    const { ask } = await lecture()
    let calls = 0
    modelProvider.script(() => ({ content: ++calls === 1 ? 'A text response' : 'I need the missing value.' }))
    const { turn } = await json(await ask('Teach me the missing value', { ...lessonAt(1, 1), newPage: true }))
    expect(calls).toBe(2)
    expect(turn.reply).toMatchObject({ pageNotCreated: true, explanation: 'I need the missing value.' })
    expect(turn.reply.steers).toBeUndefined()
  })

  async function proposeRatio() {
    const fixture = await lecture()
    const { ask, read, lecturePath, learningPath } = fixture
    const page = {
      id: 'idea',
      regions: [{ id: 'graph', kind: 'figure', box: box(0, 0, 60, 100) }, { id: 'words', kind: 'flow', box: box(62, 0, 38, 100) }],
      objects: [
        { id: 'curve', region: 'graph', box: box(0, 0, 100, 100), kind: 'plot', x: [0, 4], xLabel: 'turns', graphs: [{ fn: '2 x' }] },
        { id: 'rule', region: 'words', kind: 'text', text: 'Twice the turns, twice the voltage.' },
      ],
      steps: [
        { id: 'draw', say: 'Here the voltage grows with the turns.', ops: [{ op: 'add', id: 'curve' }] },
        { id: 'read', say: 'So the ratio of turns is the ratio of voltages.', ops: [{ op: 'add', id: 'rule' }] },
      ],
    }
    modelProvider.script(request => {
      if (userInput(request).question !== 'Teach me the ratio') return undefined
      const results = toolResults(request.messages)
      if (results.has('page')) return { content: 'Play the page to see the ratio built up.' }
      if (results.has('broken')) return { tool_calls: [toolCall('page', 'teach_page', { page })] }
      return { tool_calls: [toolCall('broken', 'teach_page', { page: { ...page, steps: [{ id: 'read', say: 'Read', ops: [{ op: 'emphasize', id: 'rule', mark: 'circle' }] }] } })] }
    })
    const chat = newId()
    const { turn } = await json(await ask('Teach me the ratio', lessonAt(1, 1), chat))
    const [taught] = turn.reply.proposal.shapes
    expect(taught).toEqual({ id: expect.any(String), kind: 'lesson', box: box(0, belowLecture, boardSizes.lesson.width, boardSizes.lesson.height), lang: 'en', page: {
      ...page, objects: [{ ...page.objects[0], grid: false, graphs: [{ fn: '2 x', color: 'blue' }] }, { ...page.objects[1], color: 'ink' }],
    } })

    const { board } = await json(await read(lecturePath))
    const path = `${learningPath}/boards/${board.id}`
    return { ...fixture, chat, turn, page, taught, path, proposal: `${path}/proposals/${turn.reply.proposalId}` }
  }

  async function teachRatio() {
    const fixture = await proposeRatio()
    const { reader, proposal, taught } = fixture
    const kept = await json(await call(proposal, { cookie: reader.cookie, method: 'PUT', body: { revision: 0 } }))
    expect(kept.kept).toEqual([expect.objectContaining(taught)])
    const focus = { ...lessonAt(1, 1), selection: [taught.id], taughtStep: 1 }
    return { ...fixture, focus, kept }
  }

  it('resolves an unkept step only for its learner and retires it on discard', async () => {
    const { ask, reader, peer, admit, place, chat, taught, read, proposal } = await proposeRatio()
    const board = { ...lessonAt(1, 1), taughtTurn: 1, taughtStep: 2 }
    await admit(peer)
    await expectStatus(askTutor(peer.cookie, { kind: 'learning', question: 'Explain this step', previous: 1, board, place }, chat), 404)
    await json(await ask('Explain this step', board, chat, 1))
    expect(userInput(modelProvider.lastChat().body).boardState.taught).toMatchObject({ item: taught.id, step: 2 })
    await expectStatus(call(proposal, { cookie: reader.cookie, method: 'DELETE' }), 204)
    const original = (await json(await read(conversationPath(chat)))).turns[0].reply
    expect(original.explanation).toBeTruthy()
    expect(original.proposal ?? original.drawing).toBeUndefined()
    await expectStatus(ask('Explain it again', board, chat, 2), 409)
  })

  it('replays the original page after Keep and binds a paused step to its readable conversation', async () => {
    const { reader, ask, read, chat, turn, taught, path, proposal } = await teachRatio()
    await expectStatus(call(proposal, { cookie: reader.cookie, method: 'DELETE' }), 404)
    const focus = { ...lessonAt(1, 1), taughtTurn: 1, taughtStep: 1 }
    await expectStatus(ask('Wrong thread', focus), 409)
    await expectStatus(ask('Bad step', { ...focus, taughtStep: 99 }, chat, 1), 400)
    await expectStatus(ask('Conflicting focus', { ...focus, selection: ['title'] }, chat, 1), 400)
    await expectStatus(call(`${path}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 1, put: [], remove: [taught.id] } }), 200)
    const original = (await json(await read(conversationPath(chat)))).turns[0].reply
    expect(original.drawing).toEqual(turn.reply.proposal)
    expect(original.proposal).toBeUndefined()
    for (let previous = 1; previous <= tutorLimits.historyTurns; previous++) {
      await json(await ask('A later question', lessonAt(1, 1), chat, previous))
    }
    await json(await ask('Explain this step', focus, chat, tutorLimits.historyTurns + 1))
    expect(userInput(modelProvider.lastChat().body).boardState.taught).toMatchObject({ item: taught.id, step: 1 })
    await expectStatus(ask('No page', { ...focus, taughtTurn: 2 }, chat, tutorLimits.historyTurns + 2), 409)
  })

  it('repairs a page and reads the selected step only from the learner’s own kept page', async () => {
    const { ask, reader, peer, admit, place, page, taught, focus, kept, path } = await teachRatio()
    expect(toolResults(modelProvider.lastChat().body.messages).get('broken').error).toMatch(/not on the board yet/)
    // Access to the same lecture never grants a peer access to the learner's paused page.
    const peerAsk = () => askTutor(peer.cookie, { kind: 'learning', question: 'Explain this step', place, board: focus })
    await expectStatus(peerAsk(), 404)
    await admit(peer)
    await expectStatus(peerAsk(), 409)
    await json(await ask('Explain this step', focus))
    expect(userInput(modelProvider.lastChat().body).boardState.taught).toEqual({
      item: taught.id, step: 1, total: 2, say: page.steps[0]!.say, visible: [{ id: 'curve', kind: 'plot', text: 'turns\ny = 2 x' }],
    })
    await expectStatus(ask('Invalid step', { ...focus, taughtStep: page.steps.length + 1 }), 400)
    await expectStatus(ask('Ambiguous selection', { ...focus, selection: [taught.id, 'title'] }), 400)
    await expectStatus(ask('Unselected', { ...focus, selection: [] }), 400)
    await expectStatus(ask('Invented words', { ...focus, taughtStep: { step: 1, say: 'Made up' } }), 400)
    // Kept, it is the learner's like any item: a save of it keeps it, and the tutor reads it as what its steps say.
    const moved = kept.kept.map(({ evidence: _evidence, ...item }: { evidence?: unknown; box: object }) => ({ ...item, box: { ...item.box, x: 40 } }))
    await expectStatus(call(`${path}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 1, put: moved, remove: [] } }), 200)
    await json(await ask('What did the page say?', lessonAt(1, 1)))
    expect(userInput(modelProvider.lastChat().body).boardState.items).toEqual([expect.objectContaining({ kind: 'lesson', text: page.steps.map(step => step.say).join('\n') })])
  })

  it('reserves a fresh page clear of the lecture and stored items and retires an obstructed preview', async () => {
    const { ask, read, reader, lecturePath, focus, taught, path } = await teachRatio()
    // The first position overlaps the authored row and the second the saved page. Only the third is free.
    const free = { x: boardSizes.lesson.width + boardLimits.layoutGap, y: belowLecture }
    const next = await json(await ask('Teach me the ratio', { ...focus, newPage: true, pageSpots: [...focus.pageSpots, free] }))
    const request = modelProvider.lastChat().body
    expect(userInput(request).boardState.newPage).toBe(true)
    const offered = request.tools!.map(tool => tool.function.name)
    expect(offered).toContain('teach_page')
    expect(offered).toContain('read_board')
    expect(systemPrompt(request)).toContain('explicitly requested a new page')
    expect(systemPrompt(request)).toContain('xLabel and yLabel')
    expect(systemPrompt(request)).not.toMatch(/add_items|update_items|generate_image/)
    expect(offered).not.toContain('add_items')
    expect(offered).not.toContain('update_items')
    expect(next.turn.reply.proposal.shapes[0].box).toEqual({ ...free, ...boardSizes.lesson })
    const blocked = await json(await ask('Teach me the ratio', { ...focus, newPage: true }))
    expect(blocked.turn.reply.pageNotCreated).toBe(true)
    expect(blocked.turn.reply.proposal).toBeUndefined()
    expect(toolResults(modelProvider.lastChat().body.messages).get('page').error).toMatch(/No open space/)
    // Even with the latest revision a saved edit occupying the preview blocks Keep.
    const note = { kind: 'note', id: newId(), text: 'x'.repeat(boardObjectLimits.textChars), box: { ...free, width: 100, height: 100 } }
    await expectStatus(call(`${path}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 1, put: [note], remove: [] } }), 200)
    await expectStatus(call(`${path}/proposals/${next.turn.reply.proposalId}`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 2 },
    }), 409)
    const current = await json(await read(lecturePath))
    expect(current.board.content.revision).toBe(2)
    expect(current.board.content.items.map((item: { id: string }) => item.id)).toEqual([taught.id, note.id])

    // The browser's first suggestion is occupied by an item that does not fit the tutor's context.
    await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', siteLimitRanges.tutorBoardTokens.min)
    try {
      const clear = { x: 2 * free.x, y: belowLecture }
      const result = await json(await ask('Teach me the ratio', { ...focus, pageSpots: [free, clear] }))
      expect(userInput(modelProvider.lastChat().body).boardState.partialBoard).toBe(true)
      expect(result.turn.reply.proposal.shapes[0].box).toEqual({ ...clear, ...boardSizes.lesson })
    } finally {
      await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', siteLimitDefaults.tutorBoardTokens)
    }
    // Clearing the space later does not revive a rejected preview.
    await expectStatus(call(`${path}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 2, put: [], remove: [note.id] } }), 200)
    await expectStatus(call(`${path}/proposals/${next.turn.reply.proposalId}`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 3 },
    }), 409)
  })
})
