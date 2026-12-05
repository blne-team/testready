import { seedModelProfile } from './helpers/ai'
import { beforeEach, describe, expect, it } from 'vitest'
import { canvasLimits, canvasSizes, learningLimits, lectureDraftLimits, lectureSteps, newId } from '@testready/shared'
import { lectureCanvas } from '../src/learning/card-layout'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { messageText, systemPrompt, toolCall } from './helpers/completion'
import { signedIn, sql, count } from './helpers/fixtures'
import { author, learningFixture, sourceText, unlinkedText } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

type Item = { id: string; kind: string; text: string; cue?: number; narration?: string; question?: object; media?: string; startMs?: number;
  x: number; y: number; width: number; height: number; points?: number[] }

const step = (fields: object) => ({
  purpose: 'explain', title: 'The method', narration: 'Listen as the method unfolds.', explanation: 'The approved winding method in brief.',
  keyPoints: ['Wind evenly.', 'Count every turn.'], example: 'Worked: 2 turns × 3 layers = 6 turns.',
  diagram: { nodes: [{ id: 'a', label: 'Input' }, { id: 'b', label: 'Output' }, { id: 'c', label: 'Core' }],
    edges: [{ from: 'a', to: 'b', label: 'flows' }, { from: 'a', to: 'missing', label: 'dropped' }] },
  sources: ['S1', 'S7'], clip: 'T1', slide: '', quiz: 'Q1', ...fields,
})

/** Scripts the drafting model to submit `steps`, and keeps the prompt it was sent. */
function scriptDraft(steps: object[]) {
  const sent = { prompt: '', system: '' }
  modelProvider.script(request => {
    if (!systemPrompt(request).startsWith('You are an expert teacher')) return undefined
    sent.system = systemPrompt(request)
    sent.prompt = messageText(request.messages[1])
    return { tool_calls: [toolCall('draft', 'submit_result', { steps })] }
  })
  return sent
}

describe('lecture drafter', () => {
  it('writes a lecture as presented steps grounded in its cited sections and the question bank', async () => {
    const { staff, reader, practice, lectureId, reference, author: staffAuthor } = await learningFixture()
    // The current outline is kept: a step frame and the key point inside it.
    const outline = [
      { id: newId(), kind: 'step', x: 0, y: 0, width: 800, height: 400, text: 'Intro', color: 'ink' },
      { id: newId(), kind: 'note', x: 32, y: 96, width: 240, height: 156, text: 'Remember this', color: 'blue' },
    ]
    expect(await json(await staffAuthor(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 1, items: outline }))).toEqual({ canvas: { revision: 2, items: outline } })
    const sent = scriptDraft([step({}), step({
      title: 'Check', narration: 'Now check your understanding.', explanation: 'Check it.', keyPoints: [], example: '',
      diagram: { nodes: [{ id: 'x', label: 'Alone' }], edges: [] }, sources: ['[S1]'], clip: '', slide: '', quiz: '[Q1]',
    })])
    const draft = (body: object, cookie = staff.cookie) => author(cookie, `/lectures/${lectureId}/draft`, 'POST', body)
    expect((await draft({ instructions: '', revision: 2 }, reader.cookie)).status).toBe(403)
    expect(await json(await draft({ instructions: '', revision: 1 }), 409)).toEqual({ error: 'management_conflict' })
    expect(sent.prompt).toBe('')

    const { lecture, unknown } = await json(await draft({ instructions: 'Use plain words.', revision: 2 }))
    // Labels the model invented are dropped and named to the author.
    expect(unknown).toEqual(['S7'])
    expect(sent.prompt).toContain('Lecture: Study and practise\nObjectives: Explain the method.')
    expect(sent.prompt).toContain(`[S1] Approved learner reference — Page 2\n${sourceText}`)
    // Only the sections the lecture cites are offered, and every question of the collection's latest release.
    expect(sent.prompt).not.toContain(unlinkedText)
    expect(sent.prompt).toContain(`[Q1] (${practice.resource}) ${practice.questions[0]!.stem}`)
    expect(sent.prompt).toContain('Outline to keep:\n1. Intro\n  - Remember this')
    expect(sent.prompt).toContain("Author's instructions:\nUse plain words.")
    expect(sent.prompt).not.toContain('Lecture recording transcript')
    expect(sent.system).toMatch(/narration[^]*diagram[^]*example[^]*quiz/)

    expect(lecture.revision).toBe(3)
    expect(lecture.references).toEqual([reference])
    const items = lecture.items as Item[]
    expect(items.map(item => [item.kind, item.text, item.cue])).toEqual([
      ['text', 'Study and practise', undefined], ['note', 'Explain the method.', undefined],
      ['step', 'The method', undefined],
      ['text', 'The approved winding method in brief.\n\n— Approved learner reference — Page 2', 1],
      ['rectangle', 'Input', 2], ['rectangle', 'Output', 2], ['rectangle', 'Core', 2],
      ['arrow', '', 3], ['text', 'flows', 3],
      ['note', 'Wind evenly.', 4], ['note', 'Count every turn.', 5],
      ['rectangle', 'Worked: 2 turns × 3 layers = 6 turns.', 6],
      ['quiz', practice.questions[0]!.stem, 7],
      // A question is asked once, a one-box diagram is no diagram, and a clip needs a recording.
      ['step', 'Check', undefined], ['text', 'Check it.\n\n— Approved learner reference — Page 2', 1],
    ])
    const [, , first, , input, output] = items
    // The outline's step frame keeps its id, so learners' notes and answers stay with the step.
    expect(first).toMatchObject({ id: outline[0]!.id, narration: 'Listen as the method unfolds.' })
    expect(items.find(item => item.kind === 'quiz')!.question).toEqual({ slug: practice.resource, version: 1, id: practice.questions[0]!.id })
    // The arrow runs from the edge of one box to the edge of the next, clear of their labels, and every item sits inside
    // its step's frame.
    const arrow = items.find(item => item.kind === 'arrow')!
    expect([arrow.x, arrow.y]).toEqual([input!.x + input!.width, input!.y + input!.height / 2])
    expect(arrow.points).toEqual([0, 0, output!.x - (input!.x + input!.width), output!.y - input!.y])
    const frames = items.filter(item => item.kind === 'step')
    for (const item of items.slice(3, 13)) expect(item.y + item.height).toBeLessThanOrEqual(frames[0]!.y + frames[0]!.height)
    expect(frames[1]!.y).toBeGreaterThan(frames[0]!.y + frames[0]!.height)

    expect(await count('SELECT tokens AS count FROM ai_daily_usage WHERE user_id = ?', staff.id)).toBeGreaterThan(0)
    expect((await json(await manage(staff.cookie, '/audit'))).events.map((event: { action: string }) => event.action)).toContain('lecture.drafted')
    // The draft is a draft: learners see it once the author publishes it.
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
  })

  it('cites the learning\'s sections when the lecture cites none, and plays the lecture recording when it has one', async () => {
    const { staff, lectureId, reference, unlinkedSection, author: staffAuthor } = await learningFixture()
    const { lecture: current } = await json(await staffAuthor(`/lectures/${lectureId}`))
    const { learningId, title, objectives, links, practice } = current
    const { revision } = (await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', {
      learningId, title, objectives, links, practice, revision: current.revision, references: [],
    }))).lecture
    const media = { id: newId(), contentType: 'audio/mpeg', durationMs: 60_000, cues: [
      { startMs: 0, endMs: 10_000, text: 'Welcome to the method.' },
      { startMs: 12_000, endMs: 30_000, text: 'Now count every turn.', chapter: 'Counting turns' },
    ] }
    await sql("UPDATE learning_lectures SET draft = json_set(draft, '$.media', json(?)) WHERE id = ?", JSON.stringify(media), lectureId)
    const sent = scriptDraft([
      step({ sources: ['S2', 'S1'], clip: 'T2', quiz: '' }),
      step({ title: 'Recap', sources: [], clip: 'T9', quiz: 'Q99', diagram: { nodes: [], edges: [] } }),
    ])
    const { lecture, unknown } = await json(await author(staff.cookie, `/lectures/${lectureId}/draft`, 'POST', { instructions: '', revision }))
    expect(unknown).toEqual(['Q99', 'T9'])
    expect(sent.prompt).toContain('[S1] Approved learner reference — Page 2')
    expect(sent.prompt).toContain('[S2] Approved learner reference — Page 3')
    expect(sent.prompt).toContain('Lecture recording transcript:\n[T1] 0:00 Welcome to the method.\n[T2] 0:12 Now count every turn.')
    // The lecture now cites what its steps teach from, in the order the steps cite it.
    expect(lecture.references).toEqual([{ ...reference, sectionId: unlinkedSection }, reference])
    const clips = (lecture.items as Item[]).filter(item => item.kind === 'clip')
    expect(clips).toEqual([expect.objectContaining({ media: media.id, startMs: 12_000, text: 'Counting turns', cue: 7 })])
    expect((lecture.items as Item[]).filter(item => item.kind === 'quiz')).toEqual([])
    expect(lecture.media).toEqual(media)
  })

  it('drafts an own learning\'s lecture live, only with the tutor granted', async () => {
    const { practice, readers } = await learningFixture()
    const creator = await signedIn('drafting-creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const mine = (path: string, method?: string, body?: unknown) => author(creator.cookie, path, method, body)
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Basics', description: '', revision: null }), 200)
    await json(await mine(`/lectures/${lecture}`, 'PUT', {
      learningId: own, moduleId: module, title: 'My lecture', objectives: '', revision: null, links: [], references: [], practice: null,
    }))
    const sent = scriptDraft([step({ sources: [], clip: '', slide: '' }), step({ title: 'Two', sources: [], clip: '', slide: '', quiz: '' })])
    expect((await mine(`/lectures/${lecture}/draft`, 'POST', { instructions: '', revision: 0 })).status).toBe(404)
    expect(sent.prompt).toBe('')
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'learning.explain')", creator.id)
    const { lecture: drafted } = await json(await mine(`/lectures/${lecture}/draft`, 'POST', { instructions: '', revision: 0 }))
    expect(drafted).toMatchObject({ revision: 1, publishedRevision: 1 })
    // The collection's question bank is offered, so an own lecture can quiz from it too.
    expect((drafted.items as Item[]).find(item => item.kind === 'quiz')!.question).toEqual({ slug: practice.resource, version: 1, id: practice.questions[0]!.id })
    const { canvas } = await json(await call(`${api}/learning/learnings/${own}/lectures/${lecture}/canvas`, { cookie: creator.cookie }))
    expect(canvas.base.filter((item: Item) => item.kind === 'step').map((item: Item) => item.text)).toEqual(['The method', 'Two'])
    expect((await json(await call(`${api}/learning/learnings/${own}/lectures/${lecture}`, { cookie: creator.cookie }))).lecture.quizzes).toHaveLength(1)
  })
})

describe('lecture redrafts', () => {
  it('keep step and quiz card ids, so learners\' answers stay with their quiz', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, practice, lectureId, lecturePath, author: staffAuthor } = fixture
    const draft = async (revision: number) => {
      const { lecture } = await json(await author(staff.cookie, `/lectures/${lectureId}/draft`, 'POST', { instructions: '', revision }))
      await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: lecture.revision }), 200)
      return lecture.items as Item[]
    }
    scriptDraft([step({ clip: '', slide: '' }), step({ title: 'Check', clip: '', slide: '', quiz: '' })])
    const first = await draft(1)
    const card = first.find(item => item.kind === 'quiz')!
    const read = async () => (await json(await call(lecturePath, { cookie: reader.cookie }))).lecture
    expect((await read()).quizzes.map((quiz: { itemId: string }) => quiz.itemId)).toEqual([card.id])
    const answered = await json(await call(`${lecturePath}/quizzes/${card.id}`, { cookie: reader.cookie, method: 'PUT', body: { selected: 'A' } }))
    expect(answered.result.correct).toBe(practice.questions[0]!.answer === 'A')

    // The redraft rewrites the steps but keeps their frames and the card that asks the same question.
    scriptDraft([step({ title: 'The method, again', clip: '', slide: '', narration: 'A clearer telling.' }), step({ title: 'Check again', clip: '', slide: '', quiz: '' })])
    const second = await draft(2)
    expect(second.filter(item => item.kind === 'step').map(item => item.id)).toEqual(first.filter(item => item.kind === 'step').map(item => item.id))
    expect(second.find(item => item.kind === 'quiz')!.id).toBe(card.id)
    const after = await read()
    expect(after.quizzes).toEqual([expect.objectContaining({ itemId: card.id, result: expect.objectContaining({ selected: 'A' }) })])
  })
})

describe('drafted lecture references', () => {
  it('keep the lecture\'s cited sections and add the steps\' new ones only within the reference limit', async () => {
    const { draftedLecture } = await import('../src/learning/lecture-drafter')
    const { learningLimits } = await import('@testready/shared')
    const cited = Array.from({ length: learningLimits.references }, () => ({ materialId: newId(), revision: 0, sectionId: newId() }))
    const fresh = { materialId: newId(), revision: 0, sectionId: newId(), title: 'New guide', locator: 'Page 9', text: 'New text.' }
    const kept = { ...cited[0]!, title: 'Old guide', locator: 'Page 1', text: 'Old text.' }
    const request = {
      learning: { title: 'L', description: '', guide: null }, instructions: '', language: 'English',
      lecture: { title: 'Lecture', objectives: '', items: [], media: null }, sections: [kept, fresh], questions: [],
    }
    const steps = [{ purpose: 'explain' as const, title: 'One', narration: 'n', explanation: 'e', keyPoints: [], example: '', diagram: { nodes: [], edges: [] },
      sources: ['S1', 'S2'], clip: '', slide: '', quiz: '' }, { purpose: 'check' as const, title: 'Two', narration: 'n', explanation: 'f', keyPoints: [], example: '',
      diagram: { nodes: [], edges: [] }, sources: [], clip: '', slide: '', quiz: '' }]
    const full = draftedLecture({ steps }, request, cited)
    expect(full.references).toEqual(cited)
    // A section that could not be cited is not credited under the step either.
    expect(full.items.find(item => item.text.startsWith('e'))!.text).toBe('e\n\n— Old guide — Page 1')
    const room = draftedLecture({ steps }, request, cited.slice(1))
    expect(room.references).toEqual([...cited.slice(1), { materialId: kept.materialId, revision: 0, sectionId: kept.sectionId }])
    expect(room.items.find(item => item.text.startsWith('e'))!.text).toBe('e\n\n— Old guide — Page 1')
  })
})

describe('lecture layout', () => {
  it('keeps every item of the largest step inside its frame, whatever its line breaks', () => {
    const unbroken = (chars: number) => 'x'.repeat(chars)
    const broken = (chars: number) => Array.from({ length: Math.ceil(chars / 2) }, () => 'x').join('\n')
    const { diagramNodes, diagramEdges, keyPoints, keyPointChars, explanationChars, exampleChars, narrationChars } = lectureDraftLimits
    // Key points are one row of cards, so the bounds fit one frame.
    expect(keyPoints).toBeLessThanOrEqual(canvasSizes.columns)
    for (const text of [unbroken, broken]) {
      const nodes = Array.from({ length: diagramNodes }, (_, index) => ({ id: `n${index}`, label: unbroken(lectureDraftLimits.diagramLabelChars) }))
      const largest = {
        title: unbroken(learningLimits.title), narration: unbroken(narrationChars), explanation: text(explanationChars),
        keyPoints: Array.from({ length: keyPoints }, () => text(keyPointChars)), example: text(exampleChars),
        sources: Array.from({ length: learningLimits.references }, () => 'Wiring guide — Chapter 12'),
        diagram: { nodes, edges: Array.from({ length: diagramEdges }, (_, index) => ({ from: `n${index % diagramNodes}`, to: `n${(index + 2) % diagramNodes}`, label: 'leads to' })) },
        slides: { materialId: newId(), revision: 0, page: 1, caption: 'Deck' },
        clip: { media: newId(), startMs: 0, caption: 'Recording' },
        quiz: { slug: 'set', version: 1, id: 'q1', stem: unbroken(400) },
      }
      const items = lectureCanvas('Lecture', 'Objectives', [largest, largest])
      const steps = lectureSteps(items)
      expect(steps).toHaveLength(2)
      for (const { frame } of steps) expect(frame.height).toBeLessThanOrEqual(canvasLimits.dimension)
      // Every item but the lecture's title and objectives is inside a step, so learners are shown it as the step is presented.
      const inSteps = steps.flatMap(entry => entry.items)
      expect(inSteps).toHaveLength(items.filter(item => item.kind !== 'step').length - 2)
      expect(steps[1]!.frame.y).toBeGreaterThan(steps[0]!.frame.y + steps[0]!.frame.height)
    }
  })
})
