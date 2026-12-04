import { newId, tutorRecordingHeader } from '@testready/shared'
import { useModelProvider } from './ai'
import { api, call, expectStatus, manage } from './api'
import { systemPrompt, toolCall, toolResults, userInput } from './completion'
import { group, mixedQuestions, owner, publishedPractice, signedIn } from './fixtures'
import { modelProvider } from './model-provider'

/** A one-second spoken question, recorded the way the browser encodes it. */
export const recordedQuestion = (() => {
  const header = tutorRecordingHeader(1600)
  const recording = new Uint8Array(header.length + 3200)
  recording.set(header)
  return recording
})()

export const sourceText = 'guidedsourcexyz explains the approved winding method in this exact passage.'
export const unlinkedText = 'Unlinked material remains outside lesson scope.'

/**
 * A published learning tree: a practice collection with a root space and a topic, a lesson that cites the first
 * section of a material in a group-restricted source collection, and a reader who belongs to that group.
 */
export async function learningFixture() {
  const staff = await owner()
  const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
  const { profile } = await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })
  const reader = await signedIn('lesson-reader', { permissions: ['learning.view', 'learning.explain'] })
  const peer = await signedIn('lesson-peer', { permissions: ['learning.view', 'learning.explain'] })
  const readers = await group('Lesson source readers', [], [reader.id])

  const sourceCollection = newId()
  const materialId = newId()
  const sectionId = newId()
  const unlinkedSection = newId()
  await expectStatus(manage(staff.cookie, `/collections/${sourceCollection}`, 'PUT', { title: 'Restricted lesson materials', audience: 'groups', groupIds: [readers], revision: null }), 204)
  await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PUT', {
    collectionId: sourceCollection, title: 'Approved learner reference', edition: '2026', sourceUrl: '', bankSlugs: [], revision: null,
    sections: [{ id: sectionId, locator: 'Page 2', text: sourceText }, { id: unlinkedSection, locator: 'Page 3', text: unlinkedText }],
  }), 204)
  await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { action: 'publish', revision: 0 }), 204)
  await expectStatus(manage(staff.cookie, `/collections/${sourceCollection}`, 'PATCH', { action: 'publish', revision: 0 }), 204)

  const rootId = newId()
  const spaceId = newId()
  const lessonId = newId()
  const reference = { materialId, sectionId, revision: 0 }
  const rootInput = { collectionId: practice.collection, parentId: null, title: 'Foundations', position: 1, description: '', references: [], revision: null }
  const space = (id: string, method: string, body?: object) => manage(staff.cookie, `/learning-spaces/${id}`, method, body)
  await expectStatus(space(rootId, 'PUT', rootInput), 204)
  await expectStatus(space(spaceId, 'PUT', { ...rootInput, title: 'Topic', parentId: rootId, references: [reference, { ...reference, sectionId: unlinkedSection }] }), 204)
  const lessonInput = {
    spaceId, collectionId: practice.collection, title: 'Study and practise', objectives: 'Explain the method.', body: 'Read the method in this lesson.',
    position: 1, revision: null, links: [{ title: 'Video demonstration', url: 'https://example.test/video' }], references: [reference],
    practice: { slug: practice.resource, version: 1, questionIds: [practice.questions[0]!.id] },
  }
  await expectStatus(manage(staff.cookie, `/lessons/${lessonId}`, 'PUT', lessonInput), 204)
  return {
    staff, practice, profile, reader, peer, readers, sourceCollection, materialId, sectionId, unlinkedSection, rootId, spaceId, lessonId,
    rootInput, lessonInput, space,
    curated: `${materialId}:${sectionId}`,
    lessonPath: `${api}/learning/lessons/${lessonId}`,
    spacePath: `${api}/learning/spaces/${spaceId}`,
    async publishAll() {
      await expectStatus(space(rootId, 'PATCH', { action: 'publish', revision: 0 }), 204)
      await expectStatus(space(spaceId, 'PATCH', { action: 'publish', revision: 0 }), 204)
      await expectStatus(manage(staff.cookie, `/lessons/${lessonId}`, 'PATCH', { action: 'publish', revision: 0 }), 204)
    },
  }
}

export type LearningFixture = Awaited<ReturnType<typeof learningFixture>>

/**
 * Sends a question to a study chat; `previous` is the number of turns the client has seen. A first question (`previous`
 * 0) carries the chat's details, which create it; pass `session` for a goal, lesson or board.
 */
export function sendTurn(url: string, cookie: string, question: string, fields: { previous?: number; session?: object; [field: string]: unknown } = {}) {
  const { session, ...rest } = fields
  const first = (rest.previous ?? 0) === 0
  return call(`${url}/turns`, {
    cookie, method: 'POST',
    body: {
      question, locale: 'en', previous: 0, submissionId: newId(), curatedSources: [], privateSources: [],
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
