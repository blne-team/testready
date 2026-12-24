import equal from 'fast-deep-equal'
import { z } from 'zod'
import {
  boardObjectText, documentPageRef, lessonBoardAt, stepWords, taughtLesson, taughtPageFits, tutorLessonText, newId, solutionText, tutorBoardState, type BoardItem, type LessonObject,
  type MeasuredBox, type TutorPlace,
} from '@testready/shared'
import { badRequest, fail, type RequestContext } from '../platform/http'
import { readableLearning, visibleLecture } from '../platform/learning-visibility'
import { idField } from '../platform/request'
import { partialBoardContext } from '../tutor/board-tools'
import type { PlacedObject } from '../tutor/board-layout'
import { tutorKind } from '../tutor/conversations'
import { pagePassages, uniqueVersions, type TutorSource } from '../tutor/materials'
import { rasterImageContentType } from '../platform/stored-objects'
import { BoardImages } from './board-images'
import { fileUse } from './stored-file-uses'
import { unmadeBoardVersion } from './board-items'
import { tutorLimitsOf } from '../platform/quotas'
import { BoardProposals, turnProposal, tutorView } from './board-proposals'
import { LearningBoardRepository, type BoardRef } from './boards'
import { evidenceReadable, LearningRepository, teachingUnchanged, type LessonAt } from './repository'

type LearningPlace = Extract<TutorPlace, { kind: 'learning' }>

/**
 * What a learning conversation teaches from: the lecture it is about (its cited sections and revision) or else the
 * learning's cited sections, and the learning's guide; the learner's own materials in the learning are cited alongside.
 */
async function studyContext(c: RequestContext, learningId: string, lectureId: string | null, at?: { step: number; objects: readonly string[] }) {
  const learning = new LearningRepository(c)
  const [teaching, lecture] = await Promise.all([
    learning.learningTeaching(learningId, 'learning.read'),
    lectureId ? learning.lectureTeaching(learningId, lectureId, at) : null,
  ])
  if (!teaching || (lectureId && !lecture)) return null
  return {
    references: lecture?.publication.references ?? teaching.references,
    revision: lecture?.revision ?? null, guideRevision: teaching.guideRevision, instructions: teaching.instructions,
    title: lecture?.publication.title ?? teaching.title, learningTitle: teaching.title, description: teaching.description, lecture,
  }
}

/** An object's words as the tutor reads them on the board, at most `chars` (the site's `tutorObjectChars`); none for a drawing without any. */
const words = (text: string, chars: number) => text ? { text: text.slice(0, chars) } : {}

/**
 * A lesson object on the learner's board as the tutor sees it, at the box the browser measured: its words from the
 * published lesson, at most `chars`. Only a solved question includes choices, solution and explanation.
 */
function lessonObjectView(object: LessonObject, box: MeasuredBox, solved: boolean, chars: number) {
  const view = { id: object.id, kind: object.kind, box, ...words(tutorLessonText(object, solved), chars) }
  if (object.kind !== 'question') return view
  return {
    ...view, answered: solved,
    ...solved && { solution: solutionText(object.item), ...object.item.explanation && { explanation: object.item.explanation } },
  }
}

function taughtStep(item: Extract<BoardItem, { kind: 'lesson' }>, step: number, chars: number) {
  const state = lessonBoardAt(taughtLesson(item), step)
  const objects = new Map(item.page.objects.map(object => [object.id, object]))
  const current = item.page.steps[step - 1]
  return {
    item: item.id, step, total: item.page.steps.length,
    say: current && stepWords(current).slice(0, chars),
    visible: state.visible.map(id => {
      const object = objects.get(id)!
      return { id, kind: object.kind, ...words(boardObjectText(object), chars), marks: state.marks[id] }
    }),
  }
}

/** A board item as the tutor sees it on the board: its kind, place and words (at most `chars`), and its colour when it has one. */
const itemOnBoard = (item: BoardItem, chars: number) =>
  ({ id: item.id, kind: item.kind, box: item.box, ...'color' in item && { color: item.color }, ...words(boardObjectText(item), chars) })

/**
 * The lesson objects on the learner's board as they ask: those the steps on it leave there (`lesson.visible`), each at the
 * box the browser measured for it (`boxes`, one for each and no other), or null when the boxes do not match the objects.
 */
function lessonOnBoard(lesson: LessonAt, boxes: { id: string; box: MeasuredBox }[]) {
  const measured = new Map(boxes.map(entry => [entry.id, entry.box]))
  if (measured.size !== lesson.visible.length || lesson.visible.some(id => !measured.has(id))) return null
  return lesson.visible.map(id => ({ object: lesson.objects.get(id)!, box: measured.get(id)! }))
}

/** Conversation `c`'s learning is one learner `user` reads through its collection's audience: the tutor's reach. */
const learningReach = (user: string) => `EXISTS (SELECT 1 FROM learnings g JOIN collections lc ON lc.id = g.collection_id
  WHERE g.id = c.learning_id AND ${readableLearning('g', 'lc', user, 'audience')})`
/** The publication whose cited sections the conversation's evidence must come from: its lecture's, or its learning's. */
const cited = `CASE WHEN c.lecture_id IS NULL THEN (SELECT publication FROM learnings WHERE id = c.learning_id)
  ELSE (SELECT publication FROM learning_lectures WHERE id = c.lecture_id) END`

/**
 * A learner's conversations in a learning, about the whole learning, one published lecture or one of their own boards; a
 * conversation about a lecture is reached while the lecture is published where the learner sees it
 * (`boardId` names only a board of their own; their board on a lecture belongs to the lecture's conversations, found by
 * the lecture, as `UNIQUE (user_id, lecture_id)` makes it one). A question about a lecture or a board sends the board
 * state (`board`): what the learner sees on it, which the tutor reads and draws on through the boards' one proposal path,
 * on the learner's own board or on their board on the lecture, which the tutor's first image or proposal there makes. A
 * question about one of their boards may ask about the page a document viewer on it shows. A turn rests on the teaching
 * it was given (`teachingUnchanged`: the conversation's lecture at its revision, none for one about the learning or a
 * board, and the learning's guide revision) and on sections the lecture (or the learning) cites that the learner can
 * still read, or their own materials in the learning.
 */
export const learningTutor = tutorKind({
  read: 'learning.read',
  place: z.strictObject({ learningId: idField, lectureId: idField.optional(), boardId: idField.optional() })
    .refine(place => !(place.lectureId && place.boardId), 'A conversation is about one lecture or one board'),
  columns: (_c, place) => ({ learning_id: place.learningId, lecture_id: place.lectureId ?? null, board_id: place.boardId ?? null }),
  reach: (user, purpose) => `${learningReach(user)}
    AND (c.lecture_id IS NULL OR EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = c.lecture_id AND l.learning_id = c.learning_id
      AND ${visibleLecture('l', user)}))${purpose === 'read' ? '' : `
    AND (c.board_id IS NULL OR EXISTS (SELECT 1 FROM learning_boards b WHERE b.id = c.board_id AND b.user_id = ${user}
      AND b.learning_id = c.learning_id AND b.lecture_id IS NULL))`}`,
  readable: user => `json_extract(t.revisions, '$.lectureId') IS c.lecture_id AND ${teachingUnchanged(user, 'c.learning_id')}
    AND ${evidenceReadable('t.evidence', cited, 'c.learning_id', user)}`,
  report: `(SELECT json_object('kind', 'learning', 'learning', json_extract(g.publication, '$.title'),
      'lecture', (SELECT json_extract(l.publication, '$.title') FROM learning_lectures l WHERE l.id = c.lecture_id),
      'board', (SELECT b.title FROM learning_boards b WHERE b.id = c.board_id))
    FROM learnings g WHERE g.id = c.learning_id)`,
  proposal: turnProposal('t.id'),
  fields: {
    board: tutorBoardState.optional(),
    documentPage: documentPageRef.optional(),
  },
  async ask(c, { conversation, request, focusTurn }) {
    const { learningId, lectureId, boardId } = conversation.place as LearningPlace
    const { board: state, documentPage } = request
    // A lecture's or a board's question sends the board state, a lecture's with its lesson; a document page belongs to a board.
    if (!state !== !(lectureId || boardId) || !state?.lesson !== !lectureId || (documentPage && !boardId)) return badRequest()
    const contextChanged = () => fail(c, 'tutor_context_changed', 409)
    // A question about a lecture reads of its lesson the steps on the learner's board, the page they are on and the
    // objects they measured; never the whole lesson.
    const current = await studyContext(c, learningId, lectureId, state?.lesson && { step: state.lesson.step, objects: state.lesson.boxes.map(entry => entry.id) })
    if (!current) return contextChanged()
    const lecture = current.lecture
    const boards = new LearningBoardRepository(c)
    /** The learner's board the question is about: their own, or their board on the lecture once they have one. */
    async function boardRef(): Promise<BoardRef | undefined> {
      if (boardId) return { learningId, id: boardId }
      const id = lectureId && await boards.lectureBoardId(learningId, lectureId)
      return id ? { learningId, id } : undefined
    }
    /** Their board on the lecture, made now when the tutor first stores or stages something there. */
    async function boardToDrawOn() {
      const ref = await boardRef()
      if (ref || !lectureId) return ref
      await boards.create(learningId, newId(), { lectureId })
      return boardRef()
    }
    /**
     * The board the tutor works on: the part of the items the learner sees that it reads (`tutorSlice`: the selection
     * first, then those nearest the view, within the site's budget), as the tutor sees them, the evidence of the tutor
     * items among them, how many it leaves unread, and the board's content version. A board that is gone, out of reach or
     * not made yet has nothing on it.
     */
    async function readBoard() {
      const ref = await boardRef()
      const slice = (ref ? await boards.tutorSlice(ref, state?.selection ?? [], state?.view ?? null) : null)
        ?? { items: [], unread: 0, version: unmadeBoardVersion }
      return { ...slice, ref, items: slice.items.map(tutorView), evidence: slice.items.flatMap(item => item.evidence ?? []) }
    }
    /** The board's content version now, without reading its items again. */
    async function boardNow() {
      const ref = await boardRef()
      return ref ? boards.version(ref) : unmadeBoardVersion
    }
    const [working, details, limits] = await Promise.all([
      readBoard(), boardId ? boards.tutorDetails({ learningId, id: boardId }) : null, tutorLimitsOf(c.env.DB, c.get('scope').organization),
    ])
    if (boardId && !details) return contextChanged()
    // The lesson on a lecture's board, as far as the learner can reach it; their board state names the revision they play.
    const lesson = lecture?.lesson
    if (lecture && state?.lesson && state.lesson.revision !== lecture.revision) return contextChanged()
    if (lesson && state?.lesson && state.lesson.step > lesson.reachable) return badRequest()
    const onBoard = lesson && state?.lesson ? lessonOnBoard(lesson, state.lesson.boxes) : []
    if (!onBoard) return badRequest()
    const selection = state?.selection ?? []
    if (selection.some(id => !working.items.some(item => item.id === id) && !onBoard.some(entry => entry.object.id === id))) return contextChanged()
    let taught: ReturnType<typeof taughtStep> | undefined
    if (state?.taughtTurn !== undefined) {
      if (documentPage || selection.length || state.taughtStep === undefined) return badRequest()
      const turn = await focusTurn(state.taughtTurn)
      const drawing = turn?.reply.proposal ?? turn?.reply.drawing
      const page = drawing?.shapes.find(item => item.kind === 'lesson')
      if (!page) return contextChanged()
      if (state.taughtStep > page.page.steps.length) return badRequest()
      taught = taughtStep(page, state.taughtStep, limits.tutorObjectChars)
    } else if (state?.taughtStep !== undefined) {
      const page = working.items.find(item => item.id === selection[0])
      if (documentPage || selection.length !== 1 || page?.kind !== 'lesson' || state.taughtStep > page.page.steps.length) return badRequest()
      taught = taughtStep(page, state.taughtStep, limits.tutorObjectChars)
    }
    const source: TutorSource = { kind: 'learning', learningId, lectureId, references: current.references }
    // A document page the learner asks about must be one the conversation may cite.
    const pageText = documentPage ? await pagePassages(c, source, documentPage) : []
    if (documentPage && !pageText.length) return contextChanged()
    const { goal, ...boardContext } = details ?? { goal: '' }
    const fixed: PlacedObject[] = onBoard.map(({ object, box }) => ({ id: object.id, kind: object.kind, box, ...'points' in object && { points: object.points } }))
    const lessonObjects = onBoard.map(({ object, box }) => lessonObjectView(object, box, lecture!.solved.includes(object.id), limits.tutorObjectChars))
    return {
      source,
      board: state && {
        items: working.items, lesson: fixed, selection, evidence: uniqueVersions(working.evidence),
        partialBoard: working.unread > 0,
        unansweredStop: lessonObjects.some(item => 'answered' in item && !item.answered),
        newPage: state.newPage,
        pageSpot: async () => {
          const spots = state.pageSpots.filter(spot => taughtPageFits(spot, !!lectureId))
          if (!spots.length) return undefined
          return working.ref ? new BoardProposals(c, working.ref).pageSpot(spots) : spots[0]
        },
        storeImage: async (image, bytes) => {
          const ref = await boardToDrawOn()
          return !!ref && await new BoardImages(c, ref, fileUse).store(image, { bytes, contentType: rasterImageContentType(bytes) }, 'tutor') === 'stored'
        },
        stage: async (proposal, versions) => {
          const ref = await boardToDrawOn()
          return ref && new BoardProposals(c, ref).stage(proposal, working.items, versions)
        },
      },
      topic: goal || current.title, searchCatalog: false, teachingGuide: current.instructions,
      context: {
        ...(goal && { goal }),
        ...boardContext,
        learning: current.learningTitle,
        ...(current.description && { description: current.description }),
        ...(lecture && lesson && {
          lecture: lecture.publication.title, objectives: lecture.publication.objectives,
          lessonPage: lesson.text, lessonSteps: { reachable: lesson.reachable, total: lesson.total },
        }),
      },
      turnData: {
        ...(state && {
          boardState: {
            ...(state.newPage && { newPage: true }),
            ...(taught && { taught }),
            ...(state.view && { view: state.view }),
            ...(state.lesson && { lessonStep: state.lesson.step }),
            ...(lessonObjects.length && { lessonObjects }),
            items: working.items.map(item => item.id === taught?.item
              ? { id: item.id, kind: item.kind, box: item.box } : itemOnBoard(item, limits.tutorObjectChars)),
            ...(working.unread && partialBoardContext),
            selection,
          },
        }),
        ...(documentPage && { documentPage: { title: pageText[0]!.title, page: documentPage.page } }),
      },
      focus: pageText,
      stillAvailable: async () => {
        const [fresh, onTheBoard] = await Promise.all([studyContext(c, learningId, lectureId), boardNow()])
        return !!fresh && fresh.revision === current.revision && fresh.guideRevision === current.guideRevision &&
          equal(fresh.references, current.references) && onTheBoard === working.version
      },
      revisions: { lectureId, lectureRevision: current.revision, guideRevision: current.guideRevision },
    }
  },
})
