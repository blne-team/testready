import { newId, type LearnerLessonPages, type LectureDraft, type LectureDraftRead, type LessonNarration, type MaterialReference } from '@testready/shared'
import { expect } from 'vitest'
import { api, call, expectStatus, json, manage } from './api'
import { systemPrompt, toolCall, toolResults, userInput } from './completion'
import { group, mixedQuestions, owner, publishedPractice, signedIn, sql, unique, type TestAccount } from './fixtures'
import { sampleLesson, lessonSave } from './lessons'
import { saveMaterial, speechClip } from './materials'
import { modelProvider } from './model-provider'

/**
 * A lesson's pages read whole, as the browser reads them: `read` (the lecture read, its first page of pages as `lesson`),
 * then the rest of its pages (`GET <lessonPath>?cursor=`), each at the revision the read answered, with their pages and
 * narration (null when no page has any) joined.
 */
async function wholeLesson<Part extends LessonPages>(read: { lesson: Part }, lessonPath: string, call: (path: string) => Promise<Response>) {
  const parts = [read.lesson]
  for (let cursor = read.lesson.nextCursor; cursor !== null; cursor = parts.at(-1)!.nextCursor) {
    parts.push(await json(await call(`${lessonPath}?cursor=${cursor}`)))
    expect(parts.at(-1)!.revision).toBe(read.lesson.revision)
  }
  const narrated = parts.flatMap(part => part.narration ? [part.narration] : [])
  return { parts, pages: parts.flatMap(part => part.pages) as Part['pages'], narration: narrated.length ? Object.assign({}, ...narrated) as LessonNarration : null }
}
type LessonPages = { revision: number; pages: unknown[]; narration: LessonNarration | null; nextCursor: string | null }

/** A published lecture read whole, as the browser reads it (`wholeLesson`), with the learner's answers joined. */
export async function wholeLecture(lecturePath: string, cookie: string) {
  const read = await json(await call(lecturePath, { cookie }))
  const { parts, pages, narration } = await wholeLesson<LearnerLessonPages>(read, `${lecturePath}/lesson`, path => call(path, { cookie }))
  return { ...read, pages, answers: Object.assign({}, ...parts.map(part => part.answers)), narration }
}

/**
 * Lecture `lectureId`'s draft read whole as `staffAuthor`, as the editor reads it (`wholeLesson`): the lecture with its
 * lesson (null until it has one) and narration.
 */
export async function draftLecture(staffAuthor: (path: string) => Promise<Response>, lectureId: string): Promise<LectureDraft> {
  const read: LectureDraftRead = await json(await staffAuthor(`/lectures/${lectureId}`))
  const { lecture: { lesson: header, ...lecture } } = read
  const { pages, narration } = await wholeLesson(read, `/lectures/${lectureId}/lesson`, staffAuthor)
  return { ...lecture, lesson: header && { ...header, pages }, narration }
}

/** A one-second spoken question, recorded the way the browser encodes it. */
export const recordedQuestion = speechClip(1000)

export const sourceText = 'guidedsourcexyz explains the approved winding method in this exact passage.'
const unlinkedText = 'Unlinked material remains outside lecture scope.'

/** Calls the authoring API under `/api/v1/learning/authoring` as `cookie`. */
export function author(cookie: string, path: string, method = 'GET', body?: unknown) {
  return call(`${api}/learning/authoring${path}`, { cookie, method, body })
}

/** Prepares lecture `lectureId`'s narration as `staffAuthor`, in rounds until no clip remains, as the editor does before publishing. */
export async function prepareNarration(staffAuthor: (path: string, method?: string, body?: unknown) => Promise<Response>, lectureId: string) {
  while ((await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))).remaining);
}

/**
 * A staff learning in collection `collectionId` with one module holding one lecture, which teaches the sample lesson, as
 * `staff` authors them: the learning draws on `references`, and the lecture on `lecture`'s references and checkpoint.
 * Nothing is published until `publishAll`.
 */
async function authoredLecture(staff: TestAccount, collectionId: string, references: MaterialReference[],
  lecture: { references: MaterialReference[]; practice: { slug: string; version: number; questionIds: string[] } | null }) {
  const learningId = newId()
  const moduleId = newId()
  const lectureId = newId()
  const staffAuthor = (path: string, method = 'GET', body?: unknown) => author(staff.cookie, path, method, body)
  /** The learning's details, as a save sends them with its revision; `learningInput` creates the staff learning. */
  const learningDetails = { title: 'Foundations', description: 'Winding methods for the exam.', references }
  const learningInput = { ...learningDetails, collectionId, revision: null, owned: false }
  await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PUT', learningInput), 200)
  const moduleInput = { learningId, title: 'Topic', description: 'The winding topic.', revision: null }
  await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PUT', moduleInput), 200)
  /** The lecture's details, as a save sends them with its revision; `lectureInput` creates the lecture in its module. */
  const lectureDetails = { learningId, title: 'Study and practise', objectives: 'Explain the method.', ...lecture }
  const lectureInput = { ...lectureDetails, moduleId, revision: null }
  expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', lectureInput))).lecture).toMatchObject({ id: lectureId, revision: 0 })
  const lesson = sampleLesson()
  const revision = 1
  expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(0, lesson)))).revision).toBe(revision)
  return {
    staff, learningId, moduleId, lectureId, learningInput, learningDetails, moduleInput, lectureInput, lectureDetails, lesson, revision,
    author: staffAuthor,
    /**
     * Publishes the learning, its module and its lecture, at `lectureRevision` when its lesson changed since, with the
     * lesson's narration prepared first, in rounds, as the editor does.
     */
    async publishAll(lectureRevision = revision) {
      await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
      await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
      await prepareNarration(staffAuthor, lectureId)
      await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: lectureRevision }), 200)
    },
  }
}

/** A lecture to author, for tests about a lecture alone: the sample lesson in a learning of a new collection, unpublished. */
export async function lectureFixture() {
  const staff = await owner()
  const collectionId = newId()
  await expectStatus(manage(staff.cookie, `/collections/${collectionId}`, 'PUT', { title: 'Lectures', audience: 'signed_in', groupIds: [], revision: null }), 200)
  return authoredLecture(staff, collectionId, [], { references: [], practice: null })
}

/**
 * A staff learning in a group-restricted practice collection, the pool of its materials and practice set: it cites two
 * sections of the collection's material, and holds one module with one lecture that cites the first section, checks the
 * first practice question, and teaches the sample lesson. A reader belongs to the collection's group; a peer does not.
 * Nothing is published until `publishAll`.
 */
export async function learningFixture() {
  const staff = await owner()
  const reader = await signedIn('learning-reader', { permissions: ['learning.view', 'learning.explain'] })
  const peer = await signedIn('learning-peer', { permissions: ['learning.view', 'learning.explain'] })
  const readers = await group(unique('Learning readers'), [], [reader.id])
  const practice = await publishedPractice(staff.cookie, mixedQuestions(), { groupIds: [readers] })

  const sourceCollection = practice.collection
  const materialId = newId()
  const sectionId = newId()
  const unlinkedSection = newId()
  await expectStatus(saveMaterial(staff.cookie, materialId, {
    collectionId: sourceCollection, title: 'Approved learner reference', edition: '2026', sourceUrl: '', practiceSetIds: [], file: null,
    sections: [{ id: sectionId, locator: 'Page 2', text: sourceText, format: 'plain' }, { id: unlinkedSection, locator: 'Page 3', text: unlinkedText, format: 'plain' }],
  }, null), 200)
  await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

  const reference = { materialId, sectionId, revision: 0 }
  const lecture = await authoredLecture(staff, practice.collection, [reference, { ...reference, sectionId: unlinkedSection }], {
    references: [reference], practice: { slug: practice.slug, version: 1, questionIds: [practice.questions[0]!.id] },
  })
  const learningPath = `${api}/learning/learnings/${lecture.learningId}`
  return {
    ...lecture, practice, reader, peer, readers, sourceCollection, materialId, sectionId, unlinkedSection, reference,
    curated: `${materialId}:${sectionId}`,
    learningPath,
    lecturePath: `${learningPath}/lectures/${lecture.lectureId}`,
    /** Adds `accounts` to the collection's readers, so they can read the learning once it is published. */
    async admit(...accounts: { id: string }[]) {
      for (const { id } of accounts) await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, id)
    },
  }
}

export type LectureFixture = Awaited<ReturnType<typeof lectureFixture>>

/** A box the tutor draws. */
export const drawnBox = { kind: 'rectangle', box: { x: 20, y: 10, width: 130, height: 85 }, color: 'blue' }
/** The label the board drawing script adds. */
const drawnLabel = { kind: 'label', box: { x: 20, y: 10, width: 130, height: 40 }, text: 'Primary winding', color: 'blue' }
/**
 * Scripts the model to answer "Draw the winding" on a board and propose the label and an edit of the first
 * selected item, plus an edit of an item that was not selected, which the application must reject.
 */
export function scriptBoardDrawing() {
  modelProvider.script(request => {
    if (!systemPrompt(request).includes('<board>')) return undefined
    const { question, boardState } = userInput(request)
    if (question !== 'Draw the winding') return undefined
    const selected: string[] = boardState?.selection ?? []
    if (toolResults(request.messages).size) return { content: 'The annotated diagram uses the reference [[source:1]].' }
    return { tool_calls: [
      toolCall('board', 'add_items', { items: [drawnLabel] }),
      ...(selected.length ? [toolCall('update', 'update_items', { items: [{ id: selected[0], text: 'Annotated study note' }] })] : []),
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
