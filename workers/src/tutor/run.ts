import { aiTraceRetentionLimits, canLearn, findLocale, newId, requestBodyLimits, tutorImageDataLimit, tutorImageSource, tutorLimits, type CanvasItem, type QuestionMatch, type TutorConversationReply, type TutorImage, type TutorReply, type TutorStreamEvent } from '@testready/shared'
import { requestBodyLimit } from '../platform/http'
import { getCookie } from 'hono/cookie'
import { createImages } from '../ai/capabilities'
import { boardTools } from './canvas'
import { activeTutorRun } from './control'
import { dailyBudget, dayMs, learnerModel, recordDailyUsage } from '../ai/access'
import { AiProviderError } from '../ai/model'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { denied, reauthorize } from '../platform/authorization'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import {
  explainWithTutor, traceTokens, tutorCatalog, tutorInstructions, tutorPracticeRecord, type TutorExecutionTrace, type TutorImageTool,
  type TutorRunContent,
} from './agent'
import type { CatalogEvidence, TutorContext, tutorPrompt } from './history'
import { tutorMaterials, tutorOperations, uniqueVersions, type MaterialVersion, type TutorMediaPassage, type TutorSource } from './materials'
import { enabledTutorSkills } from './skills'

type TutorTurnResult = {
  reply: TutorReply
  materials: MaterialVersion[]
  catalog: CatalogEvidence[]
  matches?: QuestionMatch[]
}

interface TutorConversation {
  /** The follow-up and the turns before it; absent for a conversation's first question. */
  prompt?: ReturnType<typeof tutorPrompt>
  previous: Pick<TutorContext, 'materials' | 'catalog'>
  record(result: TutorTurnResult): Promise<object | null>
}

interface HostedTutorQuestion {
  conversation: () => Promise<TutorConversation | null>
  contextChanged?: 'learning_sources_changed'
  recordConflict?: 'conversation_changed'
  trace?: {
    id: string
    start(capture: () => object): Promise<void>
    finish(status: number): Promise<void>
  }
  source: TutorSource
  sessionId?: string
  /** The selected board items, when the question comes from a board; the tutor may then propose a note and a drawing. */
  board?: { items: CanvasItem[]; selection: string[] }
  teachingGuide?: string | null
  locale: string
  /** What the conversation's first explanation answers: the learner's first question, or a request on their behalf. */
  opening: string
  /** What the conversation is about, added to the learner's message to retrieve passages and related questions. */
  topic: string
  image?: unknown
  /** Data that stays the same for the whole conversation, such as the lesson or the answered question. */
  context?: Record<string, unknown>
  /** Data about this turn only, such as a playback time or the selected board items. */
  turnData?: Record<string, unknown>
  media?: TutorMediaPassage[]
  searchCatalog: boolean
  stillAvailable?: () => Promise<boolean>
  canvasOutput?: {
    selectedEvidence: MaterialVersion[]
    stage: (reply: TutorReply, evidence: MaterialVersion[]) => Promise<string | undefined>
  }
}

/** A tutor request: the question and its context, plus one inline image. */
export const tutorRequestLimit = requestBodyLimit(tutorImageDataLimit + requestBodyLimits.tools, 'tutor_request_too_large')

/** The site's run and conversation retention in milliseconds, as SQL; managers set the days in AI settings. */
export const traceRetentionMs = `(COALESCE((SELECT retention_days FROM ai_trace_settings WHERE id = 1), ${aiTraceRetentionLimits.defaultDays}) * ${dayMs})`

/** Removes Search and Learning tutor runs older than the site's retention. */
export function removeExpiredTutorRuns(db: D1Database, now = Date.now()) {
  return db.batch([
    db.prepare(`DELETE FROM tutor_runs WHERE started_at <= ?1 - ${traceRetentionMs}`).bind(now),
    db.prepare('DELETE FROM active_tutor_runs WHERE expires_at <= ?').bind(now),
  ])
}

/** D1 rows are limited to 2 MB; content beyond this keeps its shape without tool outputs, then without the prompt. */
const contentLimit = 1_000_000

/** Serializes run content for storage, shrinking it to fit the row limit. */
export function storedContent(content: TutorRunContent | undefined) {
  if (!content) return null
  const reduced = [
    content,
    { ...content, steps: content.steps.map(step => ({ ...step, toolResults: step.toolResults.map(({ name }) => ({ name, output: '[omitted]' })) })) },
    { ...content, prompt: '[omitted]', steps: [] },
  ]
  return reduced.map(value => JSON.stringify(value)).find(json => json.length <= contentLimit) ?? null
}

/** SQL that keeps `value` only when the run's learner allows saving AI conversations. */
export const consentedContent = (user: string, value: string) =>
  `CASE WHEN (SELECT save_ai_conversations FROM users WHERE id = ${user}) = 1 THEN ${value} END`

export const consentedSteers = (user: string, reply: string) =>
  `CASE WHEN (SELECT save_ai_conversations FROM users WHERE id = ${user}) = 1 THEN ${reply}
    ELSE json_remove(${reply}, '$.steers') END`

// Records metadata about non-Practice tutor runs (models, tools, retrieval references, status) for evaluation.
function tutorRun(c: RequestContext, kind: Exclude<TutorSource['kind'], 'practice'>) {
  const id = newId()
  const startedAt = Date.now()
  let capture: (() => object) | undefined
  return {
    id,
    async start(observe: () => object) {
      capture = observe
      const session = await digest(getCookie(c, SESSION_COOKIE)!)
      await c.env.DB.prepare(`INSERT INTO tutor_runs (id, user_id, kind, started_at, trace)
        SELECT ?3, ?1, ?4, ?5, ?6 WHERE ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}`)
        .bind(c.get('actor').id, session, id, kind, startedAt, JSON.stringify(observe())).run()
    },
    async finish(status: number) {
      if (!capture) return
      const { content, ...trace } = capture() as TutorExecutionTrace
      await c.env.DB.prepare(`UPDATE tutor_runs SET status = ?1, trace = ?2, content = ${consentedContent('user_id', '?3')} WHERE id = ?4`)
        .bind(status, JSON.stringify({ ...trace, elapsedMs: Date.now() - startedAt }), storedContent(content), id).run()
    },
  }
}

const imageAltChars = 240
/** Passages retrieved for a question before the model runs; it can search for more. */
const initialPassages = 4

/** Image generation for one reply, when the deployment has an image provider and the learner may use it. */
function tutorImages(c: RequestContext): (TutorImageTool & { attached: TutorImage[] }) | undefined {
  const limit = c.env.LEARNING_AI_LIMIT
  const config = c.get('aiMedia').image
  if (!limit || !config || !canLearn(c.get('actor'), 'ai.image')) return undefined
  const attached: TutorImage[] = []
  return {
    attached,
    async generate(prompt, abortSignal) {
      if (attached.length >= tutorLimits.imagesPerReply) return { error: 'This reply already has the maximum number of images.' }
      if (!(await limit.limit({ key: c.get('actor').id })).success) return { error: 'Image generation is rate limited. Answer without a new image.' }
      const [image] = await createImages(config, prompt, abortSignal)
      const source = image && tutorImageSource(`data:${image.mimeType};base64,${image.data}`)
      if (source?.kind !== 'inline') return { error: 'The image could not be created.' }
      attached.push({ src: source.src, alt: prompt.slice(0, imageAltChars) })
      return { attached: attached.length }
    },
  }
}

/**
 * Answers a tutor request. An active run sends text and board changes as Server-Sent Events, then one `reply` or `error`. A run continues when the learner disconnects, so its turn is
 * recorded and a retry of the same submission can replay it.
 */
export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  const lifecycle = input.trace ?? tutorRun(c, input.source.kind as Exclude<TutorSource['kind'], 'practice'>)
  const active = activeTutorRun(c, lifecycle.id, input.source, input.sessionId)
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  async function run(onText: (event: TutorStreamEvent) => void, open: () => void) {
    let status = 503
    try {
      const response = await answerTutor(c, { ...input, trace: lifecycle }, trace, active, onText, open)
      status = response.status
      return response
    } catch (error) {
      if (active.signal.aborted) {
        status = 409
        return c.json({ error: 'tutor_stopped' }, 409)
      }
      if (error instanceof AiProviderError) status = 502
      throw error
    } finally {
      await Promise.all([
        active.close().catch(() => console.error('TestReady could not close active tutor run')),
        lifecycle.finish(status).catch(() => console.error('TestReady could not finalize tutor run')),
        recordDailyUsage(c.env.DB, c.get('actor').id, traceTokens(trace)).catch(() => console.error('TestReady could not record AI usage')),
      ])
    }
  }
  return streamTutor(c, lifecycle.id, run)
}

// Mirrors the application error handler for failures after the event stream has started.
function errorBody(c: RequestContext, error: unknown) {
  if (error instanceof AiProviderError) return { status: 502, error: 'ai_completion_failed' }
  console.error('TestReady tutor stream failed', { requestId: c.req.header('CF-Ray'), error: error instanceof Error ? error.name : 'unknown' })
  return { status: 503, error: 'service_unavailable' }
}

/** Streams an active tutor run. Preparation errors keep their HTTP status and JSON body. */
export async function streamTutor(c: RequestContext, id: string,
  run: (onText: (event: TutorStreamEvent) => void, open: () => void) => Promise<Response>) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  // Once the learner disconnects, writes fail; the run goes on without them.
  let disconnected = false
  writer.closed.catch(() => { disconnected = true })
  const send = (event: string, data: unknown) => {
    if (disconnected) return
    writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)).catch(() => { disconnected = true })
  }
  let open!: () => void
  const answering = new Promise<'answering'>(resolve => { open = () => resolve('answering') })
  const result = run(event => send('canvas' in event ? 'canvas' : 'reset' in event ? 'reset' : 'text', event), open)
  const first = await Promise.race([result, answering]).catch(async error => {
    await writer.close()
    throw error
  })
  if (first !== 'answering') {
    await writer.close()
    return first
  }
  const finish = result
    .then(async response => {
      const body = await response.json() as object
      if (disconnected) console.warn('TestReady tutor finished after the learner disconnected', { status: response.status })
      else send(response.ok ? 'reply' : 'error', response.ok ? body : { status: response.status, ...body })
    })
    .catch(error => {
      const body = errorBody(c, error)
      if (disconnected) console.warn('TestReady tutor failed after the learner disconnected', { status: body.status })
      else send('error', body)
    })
    .finally(() => writer.close().catch(() => undefined))
  c.executionCtx.waitUntil(finish)
  return c.body(readable, 200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Tutor-Run': id })
}

async function answerTutor(c: RequestContext, input: HostedTutorQuestion,
  trace: TutorExecutionTrace & { model?: object }, active: ReturnType<typeof activeTutorRun>,
  onText: (event: TutorStreamEvent) => void, open: () => void) {
  const search = input.source.kind === 'search'
  const operation = tutorOperations[input.source.kind]
  const unavailable = () => c.json({ error: input.source.kind === 'practice' ? 'attempt_not_found' : 'not_found' }, 404)
  const image = tutorImageSource(input.image)
  if (input.image !== undefined && image?.kind !== 'inline') return c.json({ error: 'invalid_tutor_image' }, 400)
  const language = findLocale(input.locale)!
  const actorId = c.get('actor').id
  const tokens = await dailyBudget(c.env.DB, actorId)
  if (tokens <= 0) return c.json({ error: 'ai_daily_limit' }, 429)
  const { model, error, traceConfiguration } = await learnerModel(c.env, actorId)
  if (error) return c.json({ error }, error === 'rate_limited' ? 429 : 503)
  const before = await reauthorize(c, operation)
  if (!before.account) return before.response

  const catalog = input.searchCatalog ? tutorCatalog(c) : undefined
  const materials = tutorMaterials(c, input.source)
  const practice = tutorPracticeRecord(c)
  const [history, skills] = await Promise.all([input.conversation(), enabledTutorSkills(c.env.DB)])
  const expired = () => c.json({ error: input.contextChanged ?? 'tutor_context_changed' }, 409)
  if (!history) return expired()
  if (history.previous.catalog.length > tutorLimits.contextCatalog || history.previous.materials.length > tutorLimits.contextMaterials) return expired()
  if (history.previous.catalog.length && (!catalog || !await catalog.stillAccessible(history.previous.catalog))) return expired()

  if (input.trace) {
    trace.model = traceConfiguration
    await input.trace.start(() => ({ ...trace, materials: materials.referencesUsed(), catalog: catalog?.references() ?? [] }))
  }

  const followUp = history.prompt
  const message = followUp?.message ?? input.opening
  const retrieval = [...new Set([message, input.topic])].join('\n')
  const media = materials.register(input.media ?? [])
  const [matches, studyMaterials, available] = await Promise.all([
    search && catalog ? catalog.lookup(input.topic) : undefined,
    materials.lookup(retrieval, initialPassages),
    materials.available(),
  ])
  const assigned = input.source.kind === 'practice' || (!studyMaterials.length && (input.source.kind === 'lesson' || input.source.kind === 'space' || input.source.kind === 'personal'))
    ? await materials.assignedPassages() : []
  const passages = [...new Map([...media, ...assigned, ...studyMaterials].map(passage => [passage.number, passage])).values()]
  if (input.stillAvailable && !await input.stillAvailable()) return input.contextChanged ? expired() : unavailable()
  if (!await materials.stillAccessible(history.previous.materials)) return expired()

  const images = input.board ? undefined : tutorImages(c)
  const canvas = input.board ? boardTools(input.board.items, input.board.selection, onText) : undefined
  const searchable = available || passages.length ? materials : undefined
  if (!await active.start()) return (await reauthorize(c, operation)).response ?? denied(c)
  open()
  const raw = await explainWithTutor(model, {
    instructions: tutorInstructions({
      kind: input.source.kind, language: language.name, guide: input.teachingGuide, skills,
      catalog: !!catalog, materials: !!searchable, practice: !!practice, images: !!images, drawing: !!canvas,
    }),
    context: input.context,
    history: followUp ? [
      ...(followUp.initialExplanation ? [{ message: input.opening, explanation: followUp.initialExplanation }] : []),
      ...followUp.recentTurns,
    ] : [],
    message,
    turnData: {
      ...input.turnData,
      ...(matches && { practiceQuestions: matches }),
      ...(passages.length && { studyMaterials: passages }),
    },
    image: image?.src,
    maxTokens: canvas ? tutorLimits.drawingReplyTokens : tutorLimits.replyTokens,
    onText, dailyTokens: tokens, signal: active.signal, claimSteers: active.claim, seal: active.seal, checkStop: active.checkStop,
    beforeRequest: async () => {
      await active.checkStop()
      if ((await reauthorize(c, operation)).response) return false
      return !input.stillAvailable || await input.stillAvailable()
    },
  }, { skills, canvas, catalog, practice, images, materials: searchable, trace })
  if (images?.attached.length) raw.images = images.attached
  const proposal = canvas?.proposal()
  if (proposal && (proposal.note || proposal.shapes.length || proposal.updates.length)) raw.canvas = proposal

  const evidence = await catalog?.evidence() ?? []
  const access = await reauthorize(c, operation)
  if (access.response) return access.response
  if (!await materials.stillAccessible(history.previous.materials) ||
      (catalog && !await catalog.stillAccessible([...history.previous.catalog, ...evidence])) ||
      (practice && !await practice.stillAccessible())) return input.contextChanged ? expired() : denied(c)
  if (input.stillAvailable && !await input.stillAvailable()) return input.contextChanged ? expired() : unavailable()

  const reply = materials.cite(raw)
  if (!reply.explanation.trim() && !reply.images?.length && !reply.canvas) throw new AiProviderError()
  const versions = materials.versions()
  const selectedEvidence = input.canvasOutput?.selectedEvidence ?? []
  const derived = uniqueVersions([...history.previous.materials, ...versions, ...selectedEvidence])
  if (input.canvasOutput && reply.canvas) {
    const id = await input.canvasOutput.stage(reply, derived)
    if (id) reply.canvasOutputId = id
  }
  const response = await history.record({ reply, materials: uniqueVersions([...versions, ...selectedEvidence]), catalog: evidence, matches })
  if (response) return c.json(response)
  return (await reauthorize(c, operation)).response ?? (input.recordConflict
    ? c.json({ error: input.recordConflict }, 409) : expired())
}

/** A reply as stored: generated images are not kept, only the fact that the reply had them. */
export function storedTutorReply(reply: TutorReply): TutorReply {
  const { images, ...stored } = reply
  return images?.length ? { ...stored, omittedInlineImages: true } : stored
}

export function conversationReply(reply: TutorReply, turnId: string, matches?: QuestionMatch[]) {
  const result: TutorConversationReply = { ...reply, turnId }
  return matches ? { ...result, matches } : result
}
