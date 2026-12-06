import { Hono } from 'hono'
import { z } from 'zod'
import {
  canvasLimits, learningLimits, learningSessionLimits, learningToolLimits, slideText, tutorLimits, uuidPattern,
  type LearningSessionPage, type LearningSessionSource, type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn,
  type LearningSessionTurnResult, type LearningSessionList, type MaterialReference,
} from '@testready/shared'
import { hostedRoute } from '../platform/authorization'
import { digest } from '../platform/digest'
import { badRequest, pageOf, type App, type RequestContext } from '../platform/http'
import { contextText } from '../tutor/history'
import { pagePassages, uniqueVersions } from '../tutor/materials'
import { hostedTutor, storedTutorReply, tutorImageField, tutorRequestLimit } from '../tutor/run'
import { BoardImages } from './board-images'
import { boardKinds, type BoardRef } from './board-kinds'
import { CanvasTutorRepository } from './canvas-tutor'
import { documentPage, documentRef } from '../tutor/canvas'
import { mediaPassages, recordingMomentInput } from './lecture-recording'
import { LearnerMaterialRepository } from './learner-materials'
import { LearningBoardRepository } from './boards'
import { LearningRepository } from './repository'
import { LearningSessionRepository, type StoredSessionTurn } from './session-repository'
import { cursorOf, idField, idParam, idsField, keysetCursor, localeField, notFound, numberParam, optionalTrimmedField, parsed, parseValue, trimmedField } from '../platform/request'

const sourceKey = (ref: MaterialReference) => ref.materialId + ':' + ref.sectionId
const referenceId = new RegExp(uuidPattern.source.slice(0, -1) + ':' + uuidPattern.source.slice(1))

/**
 * `POST /learnings/:id/sessions/:sessionId/turns`: a question in a chat. The first question of a new chat carries the
 * chat's `session` details (it may be about one lecture or one of the learner's boards), and `previous` is 0. A chat about
 * a lecture or board sends its board selection (`items`, possibly empty); a lecture chat may ask about a moment of the
 * recording (`media`) or a material page (`slide`). A lecture chat can name the active deck slide (`slideId`). Without `citedSections` or `ownMaterials` the question uses
 * every source the chat can use.
 */
const turnBody = z.strictObject({
  session: z.strictObject({ goal: optionalTrimmedField(learningSessionLimits.goal), lectureId: idField.optional(), boardId: idField.optional() })
    .refine(session => !(session.lectureId && session.boardId), 'A chat is about one lecture or one board').optional(),
  locale: localeField,
  previous: z.number().int().min(0),
  submissionId: idField,
  question: trimmedField(learningToolLimits.queryChars),
  citedSections: z.array(z.string().regex(referenceId)).max(learningLimits.references).refine(keys => new Set(keys).size === keys.length).optional(),
  ownMaterials: idsField(learningLimits.materials).optional(),
  items: idsField(canvasLimits.selected).optional(),
  slideId: idField.optional(),
  media: recordingMomentInput.optional(),
  slide: documentRef.extend({ page: documentPage }).strict().optional(),
  image: tutorImageField.optional(),
}).refine(body => !(body.media && body.slide), 'A question is about a moment or a slide, not both')
const lastTurn = Number.MAX_SAFE_INTEGER
const changed = (c: RequestContext) => c.json({ error: 'conversation_changed' }, 409)
const sourcesChanged = (c: RequestContext) => c.json({ error: 'learning_sources_changed' }, 409)

/** A session title from its first question: the first line, shortened at a word boundary. */
function sessionTitle(question: string) {
  const line = question.split('\n')[0]!.replace(/\s+/g, ' ').trim()
  if (line.length <= learningSessionLimits.title) return line
  const cut = line.slice(0, learningSessionLimits.title - 1)
  return `${cut.slice(0, cut.lastIndexOf(' ') > learningSessionLimits.title / 2 ? cut.lastIndexOf(' ') : cut.length)}…`
}

/**
 * What a chat teaches from: the lecture it is about (its cited sections and revision) or else the learning's cited
 * sections, the learning's guide, and the learner's own materials in the learning. `labels` adds the titles the learner
 * chooses sources by.
 */
async function studyContext(c: RequestContext, repo: LearningSessionRepository, session: LearningSessionSummary, labels = false) {
  const learning = new LearningRepository(c)
  const lectureId = session.lectureId
  const [teaching, lecture, sources, curatedLabels] = await Promise.all([
    learning.learningTeaching(repo.learningId, 'learning.read'),
    lectureId ? learning.lectureTeaching(repo.learningId, lectureId, 'learning.read') : null,
    new LearnerMaterialRepository(c, repo.learningId).list(),
    labels ? (lectureId ? learning.lectureSections(repo.learningId, lectureId) : learning.sections(repo.learningId)) : [],
  ])
  if (!teaching || (lectureId && !lecture)) return null
  return {
    references: lecture?.publication.references ?? teaching.references, sources,
    revision: lecture?.revision ?? null, guideRevision: teaching.guideRevision, instructions: teaching.instructions,
    title: lecture?.publication.title ?? teaching.title, learningTitle: teaching.title, description: teaching.description, lecture,
    choices: [
      ...curatedLabels.map(source => ({ key: source.materialId + ':' + source.id, title: source.title, locator: source.locator })),
      ...(labels ? sources.map(source => ({ key: source.id, title: source.title, ownMaterial: true as const })) : []),
    ] satisfies LearningSessionSource[],
  }
}

type StudyContext = NonNullable<Awaited<ReturnType<typeof studyContext>>>

function sourcesIn(context: StudyContext | null, selection?: LearningSessionSources): LearningSessionSources {
  return {
    citedSections: context?.references.map(sourceKey).filter(key => !selection || selection.citedSections.includes(key)) ?? [],
    ownMaterials: context?.sources.map(source => source.id).filter(id => selection?.ownMaterials.includes(id)) ?? [],
  }
}

/**
 * A turn as the learner sees it: its reply only while it still rests on what it was taught from (decided in SQL, see
 * `StoredSessionTurn.readable`) and, given the learner's `selection`, on sections they selected.
 */
function project(turn: StoredSessionTurn, selection?: LearningSessionSources): LearningSessionTurn {
  const visible = turn.readable && (!selection || turn.evidence.every(version =>
    version.ownMaterial || selection.citedSections.includes(`${version.id}:${version.sectionId}`)))
  const { index, question } = turn
  return visible ? { index, question, reply: turn.reply, objects: turn.objects } : { index, question, reply: null, objects: [] }
}

/** Keeps the latest earlier turns whose combined evidence stays within the session limit, dropping the oldest first. */
function recentWithinEvidence(turns: StoredSessionTurn[]) {
  let kept = turns
  while (kept.length && uniqueVersions(kept.flatMap(turn => turn.evidence)).length > tutorLimits.sessionEvidence) kept = kept.slice(1)
  return kept
}

/** The page of a chat its first question created, with the sources that question used selected. */
async function sessionPage(c: RequestContext, repo: LearningSessionRepository, session: LearningSessionSummary,
  turn: LearningSessionTurn, selection: LearningSessionSources): Promise<LearningSessionPage> {
  const context = await studyContext(c, repo, session, true)
  return { session, turns: [turn], sources: context?.choices ?? [], selection: sourcesIn(context, selection), contextAvailable: !!context }
}

/**
 * Asks the tutor in a chat. The first question of a new chat carries the chat's details and creates it with the reply, so
 * a question that fails leaves no chat behind.
 */
async function appendTurn(c: RequestContext, repo: LearningSessionRepository, id: string) {
  const input = await parsed(c, turnBody)
  const { session: details, locale: language, previous, submissionId, question, items: selected, media: moment, slide, slideId } = input
  const existing = await repo.find(id)
  if (!existing && !details) return notFound(c)
  if (details && previous !== 0) return changed(c)
  const session: LearningSessionSummary = existing ?? {
    id, learningId: repo.learningId, title: '', goal: details!.goal, lectureId: details!.lectureId ?? null, boardId: details!.boardId ?? null,
    updatedAt: Date.now(),
  }
  const requested = { citedSections: input.citedSections, ownMaterials: input.ownMaterials }
  // The board a selection, a moment or a slide belongs to: the chat's lecture or board.
  const boardId = session.boardId ?? session.lectureId
  if (selected && !boardId) return badRequest()
  if ((moment || slideId) && !session.lectureId) return badRequest()
  const requestDigest = await digest(JSON.stringify({ previous, question, locale: language.code, details, ...requested, selected, moment, slide, slideId, image: input.image }))
  const turnResult = async (turn: LearningSessionTurn, sources: LearningSessionSources, active?: LearningSessionSummary) => {
    const result: LearningSessionTurnResult = { turn }
    if (details && turn.index === 1) {
      const created = active ?? await repo.find(id)
      if (!created) return null
      result.page = await sessionPage(c, repo, created, turn, sources)
    }
    return result
  }
  const replay = async () => {
    const saved = await repo.submission(id, submissionId)
    if (!saved) return null
    if (saved.requestDigest !== requestDigest) return changed(c)
    const active = await repo.find(id)
    if (!active) return notFound(c)
    return c.json(await turnResult(project(saved), saved.sources, active))
  }

  const alreadySaved = existing && await replay()
  if (alreadySaved) return alreadySaved
  if (!existing && await repo.atSessionLimit()) return c.json({ error: 'session_limit' }, 409)
  const current = await studyContext(c, repo, session)
  if (!current) return sourcesChanged(c)
  const selection: LearningSessionSources = {
    citedSections: requested.citedSections ?? current.references.map(sourceKey),
    ownMaterials: requested.ownMaterials ?? current.sources.map(source => source.id),
  }
  const board: BoardRef | undefined = boardId && selected
    ? { kind: session.lectureId ? 'lecture' : 'board', learningId: repo.learningId, id: boardId } : undefined
  const managed = board && new CanvasTutorRepository(c, board)
  const learning = new LearningRepository(c)
  /** The board the tutor works on; a board that is gone or out of reach has nothing on it, and its chat's sources changed. */
  async function readBoard() {
    const canvas = board && await boardKinds[board.kind].read(c, board)
    return managed && canvas ? managed.workingBoard(canvas) : { items: [], evidence: [] }
  }
  const deck = current.lecture?.publication.deck
  const activeSlide = slideId && deck?.slides.find(entry => entry.id === slideId)
  if (slideId && !activeSlide) return sourcesChanged(c)
  // The tutor sees the answer key only when the learner has answered this slide's question.
  const quizAnswers = () => session.lectureId && activeSlide && activeSlide.layout === 'quiz'
    ? learning.quizResults(repo.learningId, session.lectureId, [activeSlide.id]) : Promise.resolve([])
  // The learner's board a board chat is about, as the tutor's context names it.
  const boardDetails = () => session.boardId ? new LearningBoardRepository(c).tutorDetails(repo.learningId, session.boardId) : Promise.resolve(null)
  const [recent, working, quizzes, boardContext] = await Promise.all([
    existing ? repo.history(id, lastTurn, tutorLimits.sessionTurns) : [], readBoard(), quizAnswers(), boardDetails(),
  ])
  if ((recent[0]?.index ?? 0) !== previous) return await replay() ?? changed(c)
  const refs = current.references.filter(ref => selection.citedSections.includes(sourceKey(ref)))
  const ownMaterials = current.sources.filter(source => selection.ownMaterials.includes(source.id))
  if (refs.length !== selection.citedSections.length || ownMaterials.length !== selection.ownMaterials.length ||
    selected?.some(id => !working.items.some(item => item.id === id))) return sourcesChanged(c)
  const lecture = current.lecture
  const recording = lecture?.publication.media
  /** The lecture recording that board clips play, with its chapters to choose a moment from. */
  const clipSource = managed && recording ? { id: recording.id, durationMs: recording.durationMs,
    chapters: recording.cues.flatMap(cue => cue.chapter ? [{ title: cue.chapter, startMs: cue.startMs }] : []) } : undefined
  if (moment && (!recording || recording.id !== moment.id || current.revision !== moment.revision || moment.timeMs > recording.durationMs)) {
    return sourcesChanged(c)
  }
  // A slides page the learner asks about must come from sections the chat cites and the learner selected.
  const slidePassages = slide ? await pagePassages(c.env.DB, slide,
    refs.filter(ref => ref.materialId === slide.materialId && ref.revision === slide.revision).map(ref => ref.sectionId)) : []
  if (slide && !slidePassages.length) return sourcesChanged(c)
  const eligible = recent.filter(turn => project(turn, selection).reply &&
    turn.evidence.every(version => !version.ownMaterial || selection.ownMaterials.includes(version.id))).reverse()
  const history = recentWithinEvidence(eligible)
  const evidenceFromHistory = uniqueVersions(history.flatMap(turn => turn.evidence))
  const selectedSnapshot = JSON.stringify(working)
  return hostedTutor(c, {
    source: { kind: 'learning', learningId: repo.learningId, lectureId: session.lectureId, ownMaterialIds: selection.ownMaterials, references: refs },
    sessionId: existing?.id, locale: language,
    board: board ? {
      items: working.items, selection: selected!, recording: clipSource,
      storeImage: async (image, bytes) => await new BoardImages(c, board.kind, board).store(image, bytes) === 'stored',
    } : undefined,
    opening: question, topic: session.goal || current.title, image: input.image, searchCatalog: false,
    contextChanged: 'learning_sources_changed', recordConflict: 'conversation_changed',
    teachingGuide: current.instructions,
    context: {
      ...(session.goal && { goal: session.goal }),
      ...boardContext,
      ...(clipSource && { recording: clipSource }),
      learning: current.learningTitle,
      ...(current.description && { description: current.description }),
      ...(lecture && { lecture: lecture.publication.title, objectives: lecture.publication.objectives,
        lectureDeck: lecture.publication.deck.slides.map(slideText) }),
    },
    turnData: {
      ...(activeSlide && { activeSlide: { id: activeSlide.id, title: activeSlide.title, position: deck!.slides.indexOf(activeSlide) + 1 } }),
      ...(moment && { playbackTimeMs: moment.timeMs }),
      ...(slide && { slidePage: { title: slidePassages[0]!.title, page: slide.page } }),
      ...(managed && { selectedCanvasItems: working.items.filter(item => selected!.includes(item.id)) }),
      ...(quizzes.length && { quizAnswers: quizzes.map(({ slideId, question, result }) => ({ slideId, question, ...result })) }),
    },
    focus: moment && recording && lecture ? mediaPassages(lecture, lecture.publication.title, recording, moment) : slidePassages,
    canvasOutput: managed ? {
      selectedEvidence: working.evidence,
      stage: (reply, versions) => managed.stage(reply, working.items, versions, current.revision === null ? undefined
        : { revision: current.revision, guideRevision: current.guideRevision }),
    } : undefined,
    stillAvailable: async () => {
      const [fresh, selectedBoard, active, answers] = await Promise.all([studyContext(c, repo, session), readBoard(), existing ? repo.find(id) : session, quizAnswers()])
      if (!fresh || !active || fresh.revision !== current.revision || fresh.guideRevision !== current.guideRevision) return false
      if (JSON.stringify(answers) !== JSON.stringify(quizzes)) return false
      return JSON.stringify(fresh.references.filter(ref => selection.citedSections.includes(sourceKey(ref)))) === JSON.stringify(refs) &&
        JSON.stringify(fresh.sources.filter(source => selection.ownMaterials.includes(source.id))) === JSON.stringify(ownMaterials) &&
        JSON.stringify(selectedBoard) === selectedSnapshot
    },
    conversation: async () => ({
      prompt: history.length ? { message: question, history: history.map(turn => ({
        message: turn.question, steers: turn.reply!.steers, explanation: contextText(turn.reply!),
      })) } : undefined,
      previous: { materials: evidenceFromHistory, catalog: [] },
      async record({ reply, materials }) {
        const savedReply = storedTutorReply(reply)
        const turn = { index: previous + 1, question, reply: savedReply, objects: reply.canvas?.updates.length ? working.items.filter(item => selected!.includes(item.id)) : [],
          evidence: uniqueVersions([...evidenceFromHistory, ...materials]), sources: selection,
          revision: current.revision, guideRevision: current.guideRevision, requestDigest, readable: true }
        const start = !existing && details ? { details, title: sessionTitle(question) } : undefined
        if (await repo.record(id, previous, submissionId, turn, start)) {
          const recorded = project({ ...turn, reply: { ...reply, explanation: savedReply.explanation, omittedInlineImages: undefined } })
          return turnResult(recorded, selection)
        }
        const saved = await repo.submission(id, submissionId)
        if (saved?.requestDigest !== requestDigest) return null
        const active = await repo.find(id)
        if (!active) return null
        return turnResult(project(saved), saved.sources, active)
      },
    }),
  })
}

/** A learner's study chats in one learning: `/learnings/:id/sessions`. */
export const learningSessionRoutes = new Hono<App>()
const route = hostedRoute(learningSessionRoutes)
const repo = (c: RequestContext) => new LearningSessionRepository(c, idParam(c, 'id'))

route('GET', '/learnings/:id/sessions', 'learning.read', async c => {
  const cursor = keysetCursor(c.req.query('cursor'))
  const anchor = c.req.query('anchor')
  const sessions = repo(c)
  const rows = await sessions.list(anchor === undefined ? null : parseValue(idField, anchor), cursor)
  if (!rows.length && !await sessions.canReadLearning()) return notFound(c)
  const { page, last } = pageOf(rows, learningSessionLimits.listPage)
  return c.json({ sessions: page, nextCursor: last ? cursorOf(last.updatedAt, last.id) : null } satisfies LearningSessionList)
})

route('GET', '/learnings/:id/sessions/:sessionId', 'learning.read', async c => {
  const repository = repo(c)
  const id = idParam(c, 'sessionId')
  const start = c.req.query('before')
  const before = start === undefined ? lastTurn : numberParam(start, 1)
  const session = await repository.find(id)
  if (!session) return notFound(c)
  const pageSize = learningSessionLimits.transcriptPage
  const [rows, recent, context] = await Promise.all([repository.history(id, before, pageSize + 1),
    start === undefined ? undefined : repository.history(id, lastTurn, 1), studyContext(c, repository, session, true)])
  // Newest first: the page's last row is its earliest turn, before which the next page starts.
  const { page, last } = pageOf(rows, pageSize)
  return c.json({
    session, turns: page.reverse().map(turn => project(turn)), sources: context?.choices ?? [],
    selection: sourcesIn(context, (recent ?? rows)[0]?.sources), contextAvailable: !!context, before: last?.index,
  } satisfies LearningSessionPage)
})

route('POST', '/learnings/:id/sessions/:sessionId/turns', 'ai.learning_explain', tutorRequestLimit,
  c => appendTurn(c, repo(c), idParam(c, 'sessionId')))

// A learner may delete their own chat even after losing access to its learning; the repository checks ownership.
route('DELETE', '/learnings/:id/sessions/:sessionId', 'session', async c => {
  const removed = await repo(c).remove(idParam(c, 'sessionId'))
  return removed ? c.body(null, 204) : notFound(c)
})
