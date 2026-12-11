import { newId, tutorRecordingHeader } from '@testready/shared'
import { useModelProvider } from './ai'
import { expect } from 'vitest'
import { api, call, expectStatus, json, manage } from './api'
import { systemPrompt, toolCall, toolResults, userInput } from './completion'
import { group, mixedQuestions, owner, publishedPractice, signedIn, sql, unique } from './fixtures'
import { simpleDeck } from './decks'
import { modelProvider } from './model-provider'

/** A one-second spoken question, recorded the way the browser encodes it. */
export const recordedQuestion = (() => {
  const header = tutorRecordingHeader(1600)
  const recording = new Uint8Array(header.length + 3200)
  recording.set(header)
  return recording
})()

export const sourceText = 'guidedsourcexyz explains the approved winding method in this exact passage.'
export const unlinkedText = 'Unlinked material remains outside lecture scope.'

/** Calls the authoring API under `/api/v1/learning/authoring` as `cookie`. */
export function author(cookie: string, path: string, method = 'GET', body?: unknown) {
  return call(`${api}/learning/authoring${path}`, { cookie, method, body })
}

/**
 * A staff learning in a group-restricted practice collection, the pool of its materials and practice set: it cites two
 * sections of the collection's material, and holds one module with one lecture that cites the first section, links a
 * video, checks the first practice question, and lays out one text item on its canvas. A reader belongs to the
 * collection's group; a peer does not. Nothing is published until `publishAll`.
 */
export async function learningFixture() {
  const staff = await owner()
  const reader = await signedIn('learning-reader', { permissions: ['learning.view', 'learning.explain'] })
  const peer = await signedIn('learning-peer', { permissions: ['learning.view', 'learning.explain'] })
  const readers = await group(unique('Learning readers'), [], [reader.id])
  const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie), { groupIds: [readers] })
  const { profile } = await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })

  const sourceCollection = practice.collection
  const materialId = newId()
  const sectionId = newId()
  const unlinkedSection = newId()
  await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PUT', {
    collectionId: sourceCollection, title: 'Approved learner reference', edition: '2026', sourceUrl: '', bankSlugs: [], revision: null,
    sections: [{ id: sectionId, locator: 'Page 2', text: sourceText }, { id: unlinkedSection, locator: 'Page 3', text: unlinkedText }],
  }), 200)
  await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

  const learningId = newId()
  const moduleId = newId()
  const lectureId = newId()
  const reference = { materialId, sectionId, revision: 0 }
  const staffAuthor = (path: string, method = 'GET', body?: unknown) => author(staff.cookie, path, method, body)
  /** The learning's details, as a save sends them with its revision; `learningInput` creates the staff learning. */
  const learningDetails = {
    title: 'Foundations', description: 'Winding methods for the exam.', references: [reference, { ...reference, sectionId: unlinkedSection }],
  }
  const learningInput = { ...learningDetails, collectionId: practice.collection, revision: null, owned: false }
  await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PUT', learningInput), 200)
  const moduleInput = { learningId, title: 'Topic', description: 'The winding topic.', revision: null }
  await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PUT', moduleInput), 200)
  /** The lecture's details, as a save sends them with its revision; `lectureInput` creates the lecture in its module. */
  const lectureDetails = {
    learningId, title: 'Study and practise', objectives: 'Explain the method.',
    links: [{ title: 'Video demonstration', url: 'https://example.test/video' }], references: [reference],
    practice: { slug: practice.resource, version: 1, questionIds: [practice.questions[0]!.id] },
  }
  const lectureInput = { ...lectureDetails, moduleId, revision: null }
  expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', lectureInput))).lecture).toMatchObject({ id: lectureId, revision: 0, media: null })
  const baseItem = { id: newId(), kind: 'text', x: 0, y: -200, width: 400, height: 80, text: 'The approved winding method', color: 'ink' }
  expect(await json(await staffAuthor(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 0, items: [baseItem] }))).toEqual({ canvas: { revision: 1, items: [baseItem] } })
  const deck = simpleDeck()
  const revision = 2
  expect((await json(await staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision: 1, deck }))).lecture.revision).toBe(revision)
  const learningPath = `${api}/learning/learnings/${learningId}`
  return {
    staff, practice, profile, reader, peer, readers, sourceCollection, materialId, sectionId, unlinkedSection,
    learningId, moduleId, lectureId, reference, learningInput, learningDetails, moduleInput, lectureInput, lectureDetails, baseItem, deck, revision,
    author: staffAuthor,
    curated: `${materialId}:${sectionId}`,
    learningPath,
    lecturePath: `${learningPath}/lectures/${lectureId}`,
    sessions: `${learningPath}/sessions`,
    /** Adds `accounts` to the collection's readers, so they can read the learning once it is published. */
    async admit(...accounts: { id: string }[]) {
      for (const { id } of accounts) await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, id)
    },
    async publishAll() {
      await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
      await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
      await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision }), 200)
    },
  }
}

export type LearningFixture = Awaited<ReturnType<typeof learningFixture>>

/**
 * Sends a question to a study chat; `previous` is the number of turns the client has seen. A first question (`previous`
 * 0) carries the chat's details, which create it; pass `session` for a goal, lecture or board.
 */
export function sendTurn(url: string, cookie: string, question: string, fields: { previous?: number; session?: object; [field: string]: unknown } = {}) {
  const { session, ...rest } = fields
  const first = (rest.previous ?? 0) === 0
  return call(`${url}/turns`, {
    cookie, method: 'POST',
    body: {
      question, locale: 'en', previous: 0, submissionId: newId(), citedSections: [], ownMaterials: [],
      ...(first && { session: { goal: '', ...session } }), ...rest,
    },
  })
}

/** A box the canvas drawing script adds. */
export const drawnBox = { kind: 'rectangle', x: 20, y: 10, width: 130, height: 85, text: 'Primary winding', color: 'blue' }
/** The note the drawing script proposes; the tutor's citation marker is removed before it reaches the board. */
export const proposedNote = 'Primary winding, from Approved learner reference.'

/**
 * Scripts the model to answer "Draw the winding" on a board and propose a note, the box and an edit of the first
 * selected item, plus an edit of an item that was not selected, which the application must reject.
 */
export function scriptCanvasDrawing() {
  modelProvider.script(request => {
    if (!systemPrompt(request).includes('<board>')) return undefined
    const { question, selectedCanvasItems } = userInput(request)
    if (question !== 'Draw the winding') return undefined
    if (toolResults(request.messages).size) return { content: 'The annotated diagram uses the reference [[source:1]].' }
    return { tool_calls: [
      toolCall('board', 'add_items', { pin: `${proposedNote} [[source:1]]`, items: [drawnBox] }),
      ...(selectedCanvasItems?.length ? [toolCall('update', 'update_items', { items: [{ id: selectedCanvasItems[0].id, text: 'Annotated study note' }] })] : []),
      toolCall('denied', 'update_items', { items: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', text: 'Must not change' }] }),
    ] }

  })
}

/**
 * Orders a learning's syllabus through its route, as an author whose authoring calls `as` makes: `modules` in order, each
 * with the lectures that are to sit in it in order, at the revisions the editor lists now.
 */
export async function orderSyllabus(as: (path: string, method?: string, body?: unknown) => Promise<Response>, learningId: string,
  modules: [string, string[]][]) {
  const { workspace } = await json(await as(`/learnings/${learningId}`))
  const at = (items: { id: string; revision: number }[], id: string) => ({ id, revision: items.find(item => item.id === id)!.revision })
  return as(`/learnings/${learningId}/syllabus`, 'PUT', {
    modules: modules.map(([module, lectures]) => ({ ...at(workspace.modules, module), lectures: lectures.map(lecture => at(workspace.lectures, lecture)) })),
  })
}
