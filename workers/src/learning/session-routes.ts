import { Hono } from 'hono'
import {
  canvasLimits, findLocale, learningSessionLimits, learningToolLimits, lessonLimits, personalLearningLimits, tutorLimits, type LearningSessionInput,
  type LearningSessionPage, type LearningSessionSource, type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn,
  type LearningSessionTurnResult, type LessonReference,
} from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { CanvasTutorRepository } from './canvas-tutor'
import { digest } from '../platform/digest'
import { hostedTutor, storedTutorReply, tutorRequestLimit } from '../tutor/run'
import { badRequest, fields, integer, payload, textField, trimmedText, uuid, type App, type RequestContext } from '../platform/http'
import { mediaPassages, readMediaMoment } from './lesson-media'
import { LearningRepository } from './repository'
import { LearningSessionRepository, sessionOperations, type SessionSpaceKind, type StoredSessionTurn } from './session-repository'
import { PersonalLearningRepository } from './personal-repository'
import { contextText } from '../tutor/history'
import { uniqueVersions } from '../tutor/materials'

const sourceKey = (ref: LessonReference) => ref.materialId + ':' + ref.sectionId
const referenceId = new RegExp(uuid.source.slice(0, -1) + ':' + uuid.source.slice(1))
const lastTurn = Number.MAX_SAFE_INTEGER
const notFound = (c: RequestContext) => c.json({ error: 'not_found' }, 404)
const changed = (c: RequestContext) => c.json({ error: 'conversation_changed' }, 409)
const sourcesChanged = (c: RequestContext) => c.json({ error: 'learning_sources_changed' }, 409)

/** A session title from its first question: the first line, shortened at a word boundary. */
function sessionTitle(question: string) {
  const line = question.split('\n')[0]!.replace(/\s+/g, ' ').trim()
  if (line.length <= learningSessionLimits.title) return line
  const cut = line.slice(0, learningSessionLimits.title - 1)
  return `${cut.slice(0, cut.lastIndexOf(' ') > learningSessionLimits.title / 2 ? cut.lastIndexOf(' ') : cut.length)}…`
}


function ids(value: unknown, limit: number, pattern = uuid) {
  if (!Array.isArray(value) || value.length > limit || new Set(value).size !== value.length) return badRequest()
  return value.map(id => textField(id, pattern))
}

async function studyContext(c: RequestContext, repo: LearningSessionRepository, session: LearningSessionSummary, labels = false) {
  const learning = new LearningRepository(c)
  if (repo.kind === 'personal') {
    const personal = new PersonalLearningRepository(c)
    const [references, sources] = await Promise.all([personal.references(repo.spaceId), personal.sourceVersions(repo.spaceId)])
    return { references, sources, revision: null, guideRevision: null, instructions: null, title: session.title, description: '', lesson: null,
      choices: labels ? [
        ...references.map(ref => ({ key: sourceKey(ref), title: ref.title, locator: ref.locator })),
        ...sources.map(source => ({ key: source.id, title: source.title, private: true as const })),
      ] : [] }
  }
  const lessonId = session.lessonId
  const [lesson, space, labelsForAnchor] = await Promise.all([
    lessonId ? learning.lessonTeaching(lessonId, 'learning.read') : null,
    lessonId ? null : learning.spaceTeaching(repo.spaceId, 'learning.read'),
    labels ? (lessonId ? learning.read(lessonId) : learning.space(repo.spaceId)) : null,
  ])
  const teaching = lesson ?? space
  if (!teaching) return null
  return { references: lesson?.publication.references ?? space!.references, sources: [], revision: teaching.revision,
    guideRevision: teaching.guideRevision, instructions: teaching.instructions,
    title: lesson?.publication.title ?? space!.title, description: space?.description ?? '', lesson,
    choices: labelsForAnchor?.materials.map(source => ({ key: source.materialId + ':' + source.id, title: source.title, locator: source.locator })) ?? [] }
}

type StudyContext = NonNullable<Awaited<ReturnType<typeof studyContext>>>

function sourcesIn(context: StudyContext | null, selection?: LearningSessionSources): LearningSessionSources {
  return {
    curatedSources: context?.references.map(sourceKey).filter(key => !selection || selection.curatedSources.includes(key)) ?? [],
    privateSources: context?.sources.map(source => source.id).filter(id => selection?.privateSources.includes(id)) ?? [],
  }
}

function project(turn: StoredSessionTurn, context: StudyContext | null, selection = sourcesIn(context)): LearningSessionTurn {
  const accessible = context && turn.revision === context.revision && turn.guideRevision === context.guideRevision &&
    turn.evidence.every(version => version.personal
      ? context.sources.some(source => source.id === version.id && source.version === version.personal)
      : context.references.some(ref => ref.materialId === version.id && ref.sectionId === version.sectionId &&
        ref.revision === version.revision && selection.curatedSources.includes(sourceKey(ref))))
  const { index, question } = turn
  return accessible ? { index, question, reply: turn.reply, objects: turn.objects } : { index, question, reply: null, objects: [] }
}

/** The details of a chat its first question creates; a guided chat may be about a lesson, a personal one about a board. */
function readNewSession(kind: SessionSpaceKind, value: unknown): LearningSessionInput {
  const input = fields(value)
  if (kind === 'guided' ? input.canvasId !== undefined : input.lessonId !== undefined) return badRequest()
  return {
    goal: trimmedText(input.goal, learningSessionLimits.goal, true),
    lessonId: input.lessonId === undefined ? undefined : textField(input.lessonId, uuid),
    canvasId: input.canvasId === undefined ? undefined : textField(input.canvasId, uuid),
  }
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
  const input = await payload(c)
  const existing = await repo.find(id)
  const details = input.session === undefined ? undefined : readNewSession(repo.kind, input.session)
  if (!existing && !details) return notFound(c)
  const language = findLocale(input.locale)
  if (!language) return badRequest()
  const previous = integer(input.previous, 0)
  if (details && previous !== 0) return changed(c)
  const session: LearningSessionSummary = existing ?? {
    id, spaceId: repo.spaceId, title: '', goal: details!.goal, lessonId: details!.lessonId ?? null, canvasId: details!.canvasId ?? null, updatedAt: Date.now(),
  }
  const submissionId = textField(input.submissionId, uuid)
  const question = trimmedText(input.question, learningToolLimits.queryChars)
  // A question without a selection, such as a new chat's first, uses every source the chat can use.
  const requested = {
    curatedSources: input.curatedSources === undefined ? undefined
      : ids(input.curatedSources, lessonLimits.references * (repo.kind === 'personal' ? personalLearningLimits.topics : 1), referenceId),
    privateSources: input.privateSources === undefined ? undefined
      : ids(input.privateSources, repo.kind === 'personal' ? personalLearningLimits.materials : 0),
  }
  // A chat about a lesson or board always sends its board selection, which may be empty; the tutor can then draw.
  const selected = input.items === undefined ? undefined : ids(input.items, canvasLimits.selected)
  const boardId = session.canvasId ?? session.lessonId
  if (selected && !boardId) return badRequest()
  const moment = input.media === undefined ? undefined : readMediaMoment(input.media)
  if (moment && !session.lessonId) return badRequest()
  const requestDigest = await digest(JSON.stringify({ previous, question, locale: language.code, ...requested, selected, moment, image: input.image }))
  const respond = async (saved: StoredSessionTurn, turn: LearningSessionTurn) => {
    const result: LearningSessionTurnResult = { turn }
    if (details && turn.index === 1) {
      const created = await repo.find(id)
      if (created) result.page = await sessionPage(c, repo, created, turn, saved.sources)
    }
    return c.json(result)
  }
  const replay = async () => {
    const saved = await repo.submission(id, submissionId)
    if (!saved) return null
    if (saved.requestDigest !== requestDigest) return changed(c)
    const active = await repo.find(id)
    if (!active) return notFound(c)
    const context = await studyContext(c, repo, active)
    const access = await reauthorize(c, repo.operations.send)
    if (access.response) return access.response
    return await repo.find(id) ? respond(saved, project(saved, context)) : notFound(c)
  }

  const alreadySaved = existing && await replay()
  if (alreadySaved) return alreadySaved
  if (!existing && await repo.atSessionLimit()) return c.json({ error: 'session_limit' }, 409)
  const current = await studyContext(c, repo, session)
  if (!current) return sourcesChanged(c)
  const selection: LearningSessionSources = {
    curatedSources: requested.curatedSources ?? current.references.map(sourceKey),
    privateSources: requested.privateSources ?? current.sources.map(source => source.id),
  }
  const managed = boardId && selected ? new CanvasTutorRepository(c, repo.kind === 'guided' ? 'lesson' : 'personal', boardId) : undefined
  const learning = new LearningRepository(c)
  const personal = new PersonalLearningRepository(c)
  async function selectedItems() {
    if (!managed || !boardId || !selected?.length) return { items: [], evidence: [] }
    const canvas = session.lessonId ? await learning.canvas(boardId) : (await personal.canvas(boardId))?.canvas
    return managed.selection(canvas ?? null, selected)
  }
  const [recent, board] = await Promise.all([existing ? repo.history(id, lastTurn, tutorLimits.sessionTurns) : [], selectedItems()])
  if ((recent[0]?.index ?? 0) !== previous) return await replay() ?? changed(c)
  const refs = current.references.filter(ref => selection.curatedSources.includes(sourceKey(ref)))
  const privateSources = current.sources.filter(source => selection.privateSources.includes(source.id))
  if (refs.length !== selection.curatedSources.length || privateSources.length !== selection.privateSources.length ||
    board.items.length !== (selected?.length ?? 0)) return sourcesChanged(c)
  const recording = current.lesson?.publication.media
  if (moment && (!recording || recording.id !== moment.id || current.revision !== moment.revision || moment.timeMs > recording.durationMs)) {
    return sourcesChanged(c)
  }
  const eligible = recent.filter(turn => project(turn, current, selection).reply &&
    turn.evidence.every(version => !version.personal || selection.privateSources.includes(version.id))).reverse()
  const history = recentWithinEvidence(eligible)
  const evidenceFromHistory = uniqueVersions(history.flatMap(turn => turn.evidence))
  const publication = current.lesson?.publication
  const selectedSnapshot = JSON.stringify(board)
  const target = session.lessonId ? { kind: 'lesson' as const, id: session.lessonId, references: refs }
    : repo.kind === 'guided' ? { kind: 'space' as const, id: repo.spaceId, references: refs }
    : { kind: 'personal' as const, spaceId: repo.spaceId, privateIds: selection.privateSources, references: refs }
  return hostedTutor(c, {
    source: target, board: managed ? board.items : undefined, locale: language.code,
    opening: question, topic: session.goal || current.title, image: input.image, searchCatalog: false,
    contextChanged: 'learning_sources_changed', recordConflict: 'conversation_changed',
    teachingGuide: current.instructions,
    context: {
      ...(session.goal && { goal: session.goal }),
      ...(publication ? { lesson: publication.title, objectives: publication.objectives, lessonText: publication.body }
        : { learningSpace: current.title, ...(current.description && { description: current.description }) }),
    },
    turnData: {
      ...(moment && { playbackTimeMs: moment.timeMs }),
      ...(managed && { selectedCanvasItems: board.items }),
    },
    media: moment && recording && publication ? mediaPassages(session.lessonId!, publication.title, recording, moment) : undefined,
    canvasOutput: managed ? {
      selectedEvidence: board.evidence,
      stage: (reply, versions) => managed.stage(reply, board.items, versions, current.revision === null ? undefined
        : { revision: current.revision, guideRevision: current.guideRevision }),
    } : undefined,
    stillAvailable: async () => {
      const [fresh, selectedBoard, active] = await Promise.all([studyContext(c, repo, session), selectedItems(), existing ? repo.find(id) : session])
      if (!fresh || !active || fresh.revision !== current.revision || fresh.guideRevision !== current.guideRevision) return false
      return JSON.stringify(fresh.references.filter(ref => selection.curatedSources.includes(sourceKey(ref)))) === JSON.stringify(refs) &&
        JSON.stringify(fresh.sources.filter(source => selection.privateSources.includes(source.id))) === JSON.stringify(privateSources) &&
        JSON.stringify(selectedBoard) === selectedSnapshot
    },
    conversation: async () => ({
      prompt: history.length ? { message: question, initialExplanation: '', recentTurns: history.map(turn => ({
        message: turn.question, explanation: contextText(turn.reply!),
      })) } : undefined,
      previous: { materials: evidenceFromHistory, catalog: [] },
      async record({ reply, materials }) {
        const savedReply = storedTutorReply({ ...reply, explanation: reply.explanation.slice(0, tutorLimits.storedReplyChars) })
        const turn = { index: previous + 1, question, reply: savedReply, objects: reply.canvas?.updates.length ? board.items : [],
          evidence: uniqueVersions([...evidenceFromHistory, ...materials]), sources: selection,
          revision: current.revision, guideRevision: current.guideRevision, requestDigest }
        if (!existing) {
          const created = await repo.create(id, details!)
          if (!created || created.goal !== details!.goal || created.lessonId !== (details!.lessonId ?? null) ||
            created.canvasId !== (details!.canvasId ?? null)) return null
        }
        if (await repo.record(id, previous, submissionId, turn, sessionTitle(question))) {
          const recorded = project({ ...turn, reply: { ...reply, explanation: savedReply.explanation, omittedInlineImages: undefined } }, current)
          const result: LearningSessionTurnResult = { turn: recorded }
          if (details) {
            const created = await repo.find(id)
            if (created) result.page = await sessionPage(c, repo, created, recorded, selection)
          }
          return result
        }
        const saved = await repo.submission(id, submissionId)
        if (saved?.requestDigest !== requestDigest) return null
        const refreshed = await studyContext(c, repo, session)
        return await repo.find(id) ? { turn: project(saved, refreshed) } : null
      },
    }),
  })
}

export function learningSessionRoutes(kind: SessionSpaceKind) {
  const router = new Hono<App>()
  const route = hostedRoute(router)
  const access = sessionOperations[kind]
  const repo = (c: RequestContext) => new LearningSessionRepository(c, kind, textField(c.req.param('id'), uuid))

  route('GET', '/spaces/:id/sessions', access.read, async c => {
    const value = c.req.query('after')
    const cursor = value === undefined ? undefined : (() => {
      const match = /^(\d+):(.+)$/.exec(value)
      if (!match) return badRequest()
      return { updatedAt: integer(Number(match[1]), 0), id: textField(match[2], uuid) }
    })()
    const anchor = c.req.query('anchor')
    const sessions = repo(c)
    const rows = await sessions.list(anchor === undefined ? null : textField(anchor, uuid), cursor)
    if (!rows.length && !await sessions.canReadSpace()) return notFound(c)
    const page = rows.slice(0, learningSessionLimits.listPage)
    const last = page.at(-1)
    return c.json({ sessions: page, next: last && rows.length > page.length ? last.updatedAt + ':' + last.id : undefined })
  })

  route('GET', '/spaces/:id/sessions/:sessionId', access.read, async c => {
    const repository = repo(c)
    const id = textField(c.req.param('sessionId'), uuid)
    const start = c.req.query('before')
    const before = start === undefined ? lastTurn : integer(Number(textField(start, /^\d+$/)), 1)
    const session = await repository.find(id)
    if (!session) return notFound(c)
    const pageSize = learningSessionLimits.transcriptPage
    const [rows, recent] = await Promise.all([repository.history(id, before, pageSize + 1),
      start === undefined ? undefined : repository.history(id, lastTurn, 1)])
    const context = await studyContext(c, repository, session, true)
    if (!await repository.find(id)) return notFound(c)
    const sources: LearningSessionSource[] = context?.choices ?? []
    const turns = rows.slice(0, pageSize).reverse().map(turn => project(turn, context))
    const page: LearningSessionPage = {
      session, turns, sources, selection: sourcesIn(context, (recent ?? rows)[0]?.sources),
      contextAvailable: !!context,
      before: rows.length > pageSize ? turns[0]?.index : undefined,
    }
    return c.json(page)
  })

  route('POST', '/spaces/:id/sessions/:sessionId/turns', access.send, tutorRequestLimit,
    c => appendTurn(c, repo(c), textField(c.req.param('sessionId'), uuid)))

  // A learner may delete their own chat even after losing access to its space; the repository checks ownership.
  route('DELETE', '/spaces/:id/sessions/:sessionId', 'session', async c => {
    const removed = await repo(c).remove(textField(c.req.param('sessionId'), uuid))
    return removed ? c.body(null, 204) : notFound(c)
  })
  return router
}
