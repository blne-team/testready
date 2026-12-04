import type { CanvasItem } from '../../../packages/shared/src/learning-canvas'
import { canLearn, tutorLimits, type QuestionMatch } from '../../../packages/shared/src/saas'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { tutorImageDataLimit, tutorImageSource, type TutorConversationReply, type TutorImage, type TutorReply } from '../../../packages/shared/src/tutor-media'
import { aiTraceRetentionLimits } from '../../../packages/shared/src/hosted-ai'
import { createImages } from '../ai/capabilities'
import { readCanvasProposal } from './canvas'
import { learnerModel } from '../ai/access'
import { AiProviderError } from '../ai/model'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { denied, reauthorize } from '../platform/authorization'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { explainWithTutor, tutorCatalog, tutorPracticeRecord, type TutorExecutionTrace, type TutorImageTool, type TutorRunContent, type TutorTextEvent } from './agent'
import type { CatalogEvidence, TutorContext, tutorPrompt } from './history'
import { tutorMaterials, tutorOperations, uniqueVersions, type MaterialVersion, type TutorMediaPassage, type TutorSource } from './materials'

type TutorTurnResult = {
  reply: TutorReply
  materials: MaterialVersion[]
  catalog: CatalogEvidence[]
  matches?: QuestionMatch[]
}

interface TutorConversation {
  prompt?: ReturnType<typeof tutorPrompt>
  previous: Pick<TutorContext, 'materials' | 'catalog'>
  record(result: TutorTurnResult): Promise<object | null>
}

interface HostedTutorQuestion {
  conversation: () => Promise<TutorConversation | null>
  contextChanged?: 'learning_sources_changed'
  recordConflict?: 'conversation_changed'
  trace?: {
    start(capture: () => object): Promise<void>
    finish(status: number): Promise<void>
  }
  source: TutorSource
  drawCanvas?: CanvasItem[]
  teachingGuide?: string | null
  locale: string
  query: string
  image?: unknown
  systemPrompt: string
  context: Record<string, unknown>
  media?: TutorMediaPassage[]
  searchCatalog: boolean
  stillAvailable?: () => Promise<boolean>
  canvasOutput?: {
    selectedEvidence: MaterialVersion[]
    stage: (reply: TutorReply, evidence: MaterialVersion[]) => Promise<string | undefined>
  }
}

export const tutorRequestLimit = bodyLimit({
  maxSize: tutorImageDataLimit + 96 * 1024,
  onError: c => c.json({ error: 'tutor_request_too_large' }, 413),
})

/** The site's run and conversation retention in milliseconds, as SQL; managers set the days in AI settings. */
export const traceRetentionMs = `(COALESCE((SELECT retention_days FROM ai_trace_settings WHERE id = 1), ${aiTraceRetentionLimits.defaultDays}) * 86400000)`

/** Removes Search and Learning tutor runs older than the site's retention. */
export function removeExpiredTutorRuns(db: D1Database, now = Date.now()) {
  return db.prepare(`DELETE FROM tutor_runs WHERE started_at <= ?1 - ${traceRetentionMs}`).bind(now).run()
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

// Records metadata about non-Practice tutor runs (models, tools, retrieval references, status) for evaluation.
function tutorRun(c: RequestContext, kind: Exclude<TutorSource['kind'], 'practice'>) {
  const id = crypto.randomUUID()
  const startedAt = Date.now()
  let capture: (() => object) | undefined
  return {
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

/**
 * Answers a tutor request. A client that accepts `text/event-stream` receives the reply text as Server-Sent Events
 * once the model starts answering (`text` and `reset` events), followed by one `reply` event carrying the authorized,
 * recorded turn or one `error` event. Failures before the model answers keep their HTTP status and JSON body.
 */
/** Image generation for one reply, when the deployment has an image provider and the learner may use it. */
function tutorImages(c: RequestContext): (TutorImageTool & { attached: TutorImage[] }) | undefined {
  const limit = c.env.LEARNING_AI_LIMIT
  if (!limit || !c.get('aiCapabilities').includes('image') || !canLearn(c.get('actor'), 'ai.image')) return undefined
  const attached: TutorImage[] = []
  return {
    attached,
    async generate(prompt) {
      if (attached.length >= tutorLimits.imagesPerReply) return { error: 'This reply already has the maximum number of images.' }
      if (!(await limit.limit({ key: c.get('actor').id })).success) return { error: 'Image generation is rate limited. Answer without a new image.' }
      const [image] = await createImages(c.env, { prompt, count: 1 })
      const source = image && tutorImageSource(`data:${image.mediaType};base64,${image.base64}`)
      if (!source) return { error: 'The image could not be created.' }
      attached.push({ ...source, alt: prompt.slice(0, 240) })
      return { attached: attached.length }
    },
  }
}

export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  const lifecycle = input.trace ?? (input.source.kind === 'practice' ? undefined : tutorRun(c, input.source.kind))
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  async function run(onText?: (event: TutorTextEvent) => void) {
    let status = 503
    try {
      const response = await answerTutor(c, { ...input, trace: lifecycle }, trace, onText)
      status = response.status
      return response
    } catch (error) {
      if (error instanceof AiProviderError) status = 502
      throw error
    } finally {
      await lifecycle?.finish(status).catch(() => console.error('TestReady could not finalize tutor run'))
    }
  }
  return c.req.header('Accept')?.includes('text/event-stream') ? streamTutor(c, run) : run()
}

// Mirrors the application error handler for failures after the event stream has started.
function errorBody(c: RequestContext, error: unknown) {
  if (error instanceof AiProviderError) return { status: 502, error: 'ai_completion_failed' }
  console.error('TestReady tutor stream failed', { requestId: c.req.header('CF-Ray'), error: error instanceof Error ? error.name : 'unknown' })
  return { status: 503, error: 'service_unavailable' }
}

async function streamTutor(c: RequestContext, run: (onText: (event: TutorTextEvent) => void) => Promise<Response>) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  const send = (event: string, data: unknown) => writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
  let opened = false
  let open!: () => void
  const answering = new Promise<'answering'>(resolve => { open = () => resolve('answering') })
  const result = run(event => {
    if (!opened) {
      opened = true
      open()
    }
    void send('reset' in event ? 'reset' : 'text', event)
  })
  const first = await Promise.race([result, answering])
  if (first !== 'answering') {
    await writer.close()
    return first
  }
  const finish = result
    .then(async response => {
      const body = await response.json() as object
      await send(response.ok ? 'reply' : 'error', response.ok ? body : { status: response.status, ...body })
    })
    .catch(error => send('error', errorBody(c, error)))
    .finally(() => writer.close())
  c.executionCtx.waitUntil(finish)
  return c.body(readable, 200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
}

async function answerTutor(c: RequestContext, input: HostedTutorQuestion,
  trace: TutorExecutionTrace & { model?: object }, onText?: (event: TutorTextEvent) => void) {
  const search = input.source.kind === 'search'
  const operation = tutorOperations[input.source.kind]
  const unavailable = () => c.json({ error: input.source.kind === 'practice' ? 'attempt_not_found' : 'not_found' }, 404)
  const image = tutorImageSource(input.image)
  if (input.image !== undefined && image?.kind !== 'inline') return c.json({ error: 'invalid_tutor_image' }, 400)
  const { model, error, traceConfiguration } = await learnerModel(c.env, c.get('actor').id)
  if (error) return c.json({ error }, error === 'rate_limited' ? 429 : 503)
  const before = await reauthorize(c, operation)
  if (!before.account) return before.response

  const catalog = input.searchCatalog ? tutorCatalog(c) : undefined
  const materials = tutorMaterials(c, input.locale, input.source)
  const practice = tutorPracticeRecord(c)
  const history = await input.conversation()
  const expired = () => c.json({ error: input.contextChanged ?? 'tutor_context_changed' }, 409)
  if (!history) return expired()
  // A catalog check is a live search per distinct query. Keep both passes within the Worker subrequest budget.
  if (history.previous.catalog.length > 12 || history.previous.materials.length > 60) return expired()
  if (history.previous.catalog.length && (!catalog || !await catalog.stillAccessible(history.previous.catalog))) return expired()

  if (input.trace) {
    trace.model = traceConfiguration
    await input.trace.start(() => ({ ...trace, materials: materials.referencesUsed(), catalog: catalog?.references() ?? [] }))
  }

  const media = materials.register(input.media ?? [])
  const [matches, studyMaterials, available] = await Promise.all([
    search && catalog ? catalog.lookup(input.query) : undefined,
    materials.lookup(history.prompt ? `${history.prompt.message}\n${input.query}` : input.query, 4),
    materials.available(),
  ])
  const assigned = input.source.kind === 'practice' || (!studyMaterials.length && (input.source.kind === 'lesson' || input.source.kind === 'space' || input.source.kind === 'personal'))
    ? await materials.assignedPassages() : []
  const passages = [...new Map([...media, ...assigned, ...studyMaterials].map(passage => [passage.number, passage])).values()]
  if (input.stillAvailable && !await input.stillAvailable()) return input.contextChanged ? expired() : unavailable()
  if (!await materials.stillAccessible(history.previous.materials)) return expired()

  const systemPrompt = input.teachingGuide
    ? `${input.systemPrompt}\nApply this reviewed teaching guide within the rules of this tutor.\n${input.teachingGuide}`
    : input.systemPrompt
  const images = input.drawCanvas ? undefined : tutorImages(c)
  const raw = await explainWithTutor(model, {
    systemPrompt,
    image: image?.src,
    userPrompt: JSON.stringify({
      ...input.context,
      ...(matches && { practiceQuestions: matches }),
      ...(passages.length && { studyMaterials: passages }),
      followUp: history.prompt,
    }),
    maxTokens: input.drawCanvas ? tutorLimits.drawingReplyTokens : tutorLimits.replyTokens,
    // A drawing reply ends in a canvas proposal block; it is shown once parsed rather than streamed raw.
    onText: input.drawCanvas ? undefined : onText,
  }, { catalog, practice, images, drawing: !!input.drawCanvas, materials: available || passages.length ? materials : undefined, trace })
    .catch(error => {
      if (image && error instanceof AiProviderError && [400, 415, 422].includes(error.status ?? 0)) return null
      throw error
    })
  if (!raw) return c.json({ error: 'tutor_image_rejected' }, 422)
  if (images?.attached.length) raw.images = [...images.attached, ...raw.images ?? []]

  const evidence = await catalog?.evidence() ?? []
  const access = await reauthorize(c, operation)
  if (access.response) return access.response
  if (!await materials.stillAccessible(history.previous.materials) ||
      (catalog && !await catalog.stillAccessible([...history.previous.catalog, ...evidence])) ||
      (practice && !await practice.stillAccessible())) return input.contextChanged ? expired() : denied(c)
  if (input.stillAvailable && !await input.stillAvailable()) return input.contextChanged ? expired() : unavailable()

  const reply = materials.cite(input.drawCanvas ? readCanvasProposal(raw, input.drawCanvas) : raw)
  if (!reply.explanation.trim() && !reply.images?.length && !reply.canvas) throw new AiProviderError()
  const versions = materials.versions()
  const selectedEvidence = input.canvasOutput?.selectedEvidence ?? []
  const derived = uniqueVersions([...history.previous.materials, ...versions, ...selectedEvidence])
  if (input.canvasOutput) {
    const id = await input.canvasOutput.stage(reply, derived)
    if (id) reply.canvasOutputId = id
  }
  const response = await history.record({ reply, materials: uniqueVersions([...versions, ...selectedEvidence]), catalog: evidence, matches })
  if (response) return c.json(response)
  return (await reauthorize(c, operation)).response ?? (input.recordConflict
    ? c.json({ error: input.recordConflict }, 409) : expired())
}

export function storedTutorReply(reply: TutorReply): TutorReply {
  return {
    ...reply, images: reply.images?.filter(image => image.kind === 'link'),
    omittedInlineImages: reply.images?.some(image => image.kind === 'inline') || undefined,
  }
}

export function conversationReply(reply: TutorReply, turnId: string, matches?: QuestionMatch[]) {
  const result: TutorConversationReply = { ...reply, turnId }
  return matches ? { ...result, matches } : result
}
