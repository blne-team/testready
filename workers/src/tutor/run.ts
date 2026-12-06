import { z } from 'zod'
import { canLearn, inlineTutorImage, newId, requestBodyLimits, tutorImageDataLimit, tutorLimits, tutorPassageLimits, type CanvasItem, type QuestionMatch, type TutorConversationReply, type TutorImage, type TutorReply, type TutorStreamEvent, type TutorTurn, dayMs, type findLocale } from '@testready/shared'
import { AiLimitError, AiProviderError, errorBody, requestBodyLimit } from '../platform/http'
import { createImage } from '../ai/capabilities'
import { learnerModel, learnerModelErrorStatus, type LearnerModel } from '../ai/learner-model'
import { boardTools, type BoardMedia } from './canvas'
import { activeTutorRun } from './control'
import { learningAccess, liveAccount, savesConversations } from '../platform/access-sql'
import { denied, reauthorize } from '../platform/authorization'
import { traceRetentionDays } from '../platform/trace-retention'

import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import {
  explainWithTutor, tutorCatalog, tutorInstructions, tutorPracticeRecord, type TutorExecutionTrace, type TutorImageTool, type TutorPurpose,
  type TutorRunContent,
} from './agent'
import type { CatalogEvidence } from './history'
import { tutorMaterials, tutorOperations, uniqueVersions, type MaterialVersion, type Passage, type TutorMediaPassage, type TutorSource } from './materials'
import { enabledTutorSkills } from './skills'

type TutorTurnResult = {
  reply: TutorReply
  materials: MaterialVersion[]
  catalog: CatalogEvidence[]
  matches?: QuestionMatch[]
}

interface TutorConversation {
  /** The follow-up message and the turns before it; absent for a conversation's first question. */
  prompt?: { message: string; history: TutorTurn[] }
  /** Evidence the earlier turns relied on, rechecked before the reply is released. */
  previous: { materials: MaterialVersion[]; catalog: CatalogEvidence[] }
  /** Records the answered turn and returns the reply for the learner, or null when the conversation moved on. */
  record(result: TutorTurnResult): Promise<object | null>
}

interface HostedTutorQuestion {
  /** The conversation the question continues, read once the learner's model is known to be available. */
  conversation: (run: TutorRun) => Promise<TutorConversation | null>
  contextChanged?: 'learning_sources_changed'
  recordConflict?: 'conversation_changed'
  /** Details of what the question is about, kept in the run's trace. */
  traceDetail?: object
  source: TutorSource
  sessionId?: string
  /**
   * The board a question comes from, with the learner's selection; the tutor may then propose a note and a drawing.
   * `storeImage` keeps a generated image with the board so the tutor can place it; clips play `recording`.
   */
  board?: { items: CanvasItem[]; selection: string[]; recording?: BoardMedia['recording']; storeImage: (id: string, bytes: Uint8Array) => Promise<boolean> }
  teachingGuide?: string | null
  /** The learner's interface language, which the reply is written in. */
  locale: NonNullable<ReturnType<typeof findLocale>>
  /** What the conversation's first explanation answers: the learner's first question, or a request on their behalf. */
  opening: string
  /** What the conversation is about, added to the learner's message to retrieve passages and related questions. */
  topic: string
  /** An image the learner attached, read with `tutorImageField`. */
  image?: TutorImageInput
  /** Data that stays the same for the whole conversation, such as the lecture or the answered question. */
  context?: Record<string, unknown>
  /** Data about this turn only, such as a playback time or the selected board items. */
  turnData?: Record<string, unknown>
  /** Passages of what the learner is looking at as they ask: the recording near a moment, or a page of slides. */
  focus?: (Passage | TutorMediaPassage)[]
  searchCatalog: boolean
  stillAvailable?: () => Promise<boolean>
  canvasOutput?: {
    selectedEvidence: MaterialVersion[]
    stage: (reply: TutorReply, evidence: MaterialVersion[]) => Promise<string | undefined>
  }
}

/** An image a learner attaches to a tutor question: an inline raster image, as its media type and base64 data. */
export const tutorImageField = z.string().transform((value, context) =>
  inlineTutorImage(value) ?? (context.addIssue({ code: 'custom', message: 'Not an inline raster image' }), z.NEVER))
export type TutorImageInput = z.output<typeof tutorImageField>

/** A tutor request: the question and its context, plus one inline image. */
export const tutorRequestLimit = requestBodyLimit(tutorImageDataLimit + requestBodyLimits.tools, 'tutor_request_too_large')
/** A learning-tool request without an image, such as a generation request or a tutor report. */
export const toolsRequestLimit = requestBodyLimit(requestBodyLimits.tools)

/** The site's run and conversation retention in milliseconds, as SQL; managers set the days in AI settings. */
const traceRetentionMs = `(${traceRetentionDays} * ${dayMs})`

/**
 * Removes expired conversation turns, and tutor runs older than the site's retention; a run whose conversation is still
 * open is kept, without its saved content, until the conversation expires, because its turn depends on it.
 */
export function removeExpiredTutorRuns(db: D1Database, now = Date.now()) {
  return db.batch([
    db.prepare('DELETE FROM tutor_turns WHERE expires_at <= ?1').bind(now),
    db.prepare(`UPDATE tutor_runs SET content = NULL WHERE content IS NOT NULL AND started_at <= ?1 - ${traceRetentionMs}`).bind(now),
    db.prepare(`DELETE FROM tutor_runs AS run WHERE started_at <= ?1 - ${traceRetentionMs}
      AND NOT EXISTS (SELECT 1 FROM tutor_turns turn WHERE turn.id = run.id)`).bind(now),
    db.prepare('DELETE FROM active_tutor_runs WHERE expires_at <= ?1').bind(now),
  ])
}

/**
 * Serializes run content for storage, within `tutorLimits.storedContentChars`: content beyond it keeps its shape without
 * tool outputs, then without the prompt.
 */
function storedContent(content: TutorRunContent | undefined) {
  if (!content) return null
  const reduced = [
    content,
    { ...content, steps: content.steps.map(step => ({ ...step, toolResults: step.toolResults.map(({ name }) => ({ name, output: '[omitted]' })) })) },
    { ...content, prompt: '[omitted]', steps: [] },
  ]
  return reduced.map(value => JSON.stringify(value)).find(json => json.length <= tutorLimits.storedContentChars) ?? null
}

/** SQL that keeps `value` only when the run's learner allows saving AI conversations. */
const consentedContent = (user: string, value: string) => `CASE WHEN ${savesConversations(user)} THEN ${value} END`

export const consentedSteers = (user: string, reply: string) =>
  `CASE WHEN ${savesConversations(user)} THEN ${reply}
    ELSE json_remove(${reply}, '$.steers') END`

/**
 * A tutor run's record in `tutor_runs`, of every kind: its model, tools, retrieval references and status, for evaluation.
 * It starts when the model is about to answer and is finalized once: with the turn it answered (`commit`), or with the
 * status the run ended with (`finish`).
 */
export interface TutorRun {
  id: string
  start(capture: () => object): Promise<void>
  /** Runs `turn` in the batch that finalizes the run as answered; false, leaving the run open, when `turn` wrote nothing. */
  commit(turn: D1PreparedStatement): Promise<boolean>
  finish(status: number): Promise<void>
}

function tutorRun(c: RequestContext, kind: TutorSource['kind'], locale: string, detail: object = {}): TutorRun {
  const { DB } = c.env
  const id = newId()
  const startedAt = Date.now()
  let capture: (() => object) | undefined
  let committed = false
  const finalize = (status: number, answered: boolean) => {
    const { content, ...trace } = capture!() as TutorExecutionTrace
    return DB.prepare(`UPDATE tutor_runs SET status = ?1, trace = ?2, content = ${consentedContent('user_id', '?3')}
      WHERE id = ?4${answered ? ' AND changes() = 1' : ''}`)
      .bind(status, JSON.stringify({ ...trace, ...detail, elapsedMs: Date.now() - startedAt }), storedContent(content), id)
  }
  return {
    id,
    async start(observe) {
      capture = observe
      await DB.prepare(`INSERT INTO tutor_runs (id, user_id, kind, locale, started_at, trace)
        SELECT ?3, ?1, ?4, ?5, ?6, ?7 WHERE ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}`)
        .bind(c.get('actor').id, await sessionDigest(c), id, kind, locale, startedAt, JSON.stringify({ ...observe(), ...detail })).run()
    },
    async commit(turn) {
      const [result] = await DB.batch([turn, finalize(200, true)])
      committed = result!.meta.changes === 1
      return committed
    },
    async finish(status) {
      if (capture && !committed) await finalize(status, false).run()
    },
  }
}

/**
 * Image generation for one reply, when the deployment has an image provider and the learner may use it. With `store`,
 * each image is also kept with the board and its id returned, so the tutor can place it there.
 */
function tutorImages(c: RequestContext, store?: (bytes: Uint8Array) => Promise<string | undefined>): (TutorImageTool & { attached: TutorImage[] }) | undefined {
  const config = c.get('aiMedia').image
  if (!config || !canLearn(c.get('actor'), 'ai.image')) return undefined
  const attached: TutorImage[] = []
  return {
    attached,
    async generate(prompt, abortSignal) {
      if (attached.length >= tutorLimits.imagesPerReply) return { error: 'This reply already has the maximum number of images.' }
      if (!(await c.env.LEARNING_AI_LIMIT.limit({ key: c.get('actor').id })).success) return { error: 'Image generation is rate limited. Answer without a new image.' }
      const image = await createImage(config, prompt, abortSignal)
      attached.push({ src: image.src, alt: prompt.slice(0, tutorLimits.imageAltChars) })
      if (!store) return { attached: attached.length }
      const id = await store(image.bytes)
      return id ? { attached: attached.length, image: id } : { error: 'The board has no room for another image; the image is shown with the reply.' }
    },
  }
}

/**
 * Answers a tutor request. An active run sends text and board changes as Server-Sent Events, then one `reply` or `error`. A run continues when the learner disconnects, so its turn is
 * recorded and a retry of the same submission can replay it.
 */
export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  const run = tutorRun(c, input.source.kind, input.locale.code, input.traceDetail)
  const active = activeTutorRun(c, run.id, input.source, input.sessionId)
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  async function answer(onText: (event: TutorStreamEvent) => void, open: () => void) {
    const learner = await learnerModel(c.env, c.get('actor').id)
    if ('error' in learner) return c.json({ error: learner.error }, learnerModelErrorStatus[learner.error])
    let status = 503
    try {
      const response = await answerTutor(c, input, learner, run, trace, active, onText, open)
      status = response.status
      return response
    } catch (error) {
      if (active.signal.aborted) {
        status = 409
        return c.json({ error: 'tutor_stopped' }, 409)
      }
      if (error instanceof AiLimitError) status = error.status
      else if (error instanceof AiProviderError) status = 502
      throw error
    } finally {
      await Promise.all([
        active.close().catch(() => console.error('TestReady could not close active tutor run')),
        run.finish(status).catch(() => console.error('TestReady could not finalize tutor run')),
      ])
    }
  }
  return streamTutor(c, run.id, answer)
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

/** What the tutor helps with: a learning question is about its lecture, the learner's board it draws on, or the whole learning. */
function tutorPurpose({ source, board }: HostedTutorQuestion): TutorPurpose {
  if (source.kind !== 'learning') return source.kind
  return source.lectureId ? 'lecture' : board ? 'board' : 'learning'
}

/** Ends a run before its next model request, with the response the learner gets instead of a reply. */
class TutorRunEnded extends Error {
  constructor(readonly response: Response) {
    super('Tutor run ended')
  }
}

async function answerTutor(c: RequestContext, input: HostedTutorQuestion, learner: LearnerModel, run: TutorRun,
  trace: TutorExecutionTrace & { model?: object }, active: ReturnType<typeof activeTutorRun>,
  onText: (event: TutorStreamEvent) => void, open: () => void) {
  const search = input.source.kind === 'search'
  const operation = tutorOperations[input.source.kind]
  const unavailable = () => c.json({ error: input.source.kind === 'practice' ? 'attempt_not_found' : 'not_found' }, 404)

  const catalog = input.searchCatalog ? tutorCatalog(c) : undefined
  const materials = tutorMaterials(c, input.source)
  const practice = tutorPracticeRecord(c)
  const [history, skills] = await Promise.all([input.conversation(run), enabledTutorSkills(c.env.DB)])
  const expired = () => c.json({ error: input.contextChanged ?? 'tutor_context_changed' }, 409)
  if (!history) return expired()
  if (history.previous.catalog.length && (!catalog || !await catalog.stillAccessible(history.previous.catalog))) return expired()

  trace.model = learner.trace
  await run.start(() => ({ ...trace, materials: materials.referencesUsed(), catalog: catalog?.references() ?? [] }))

  const followUp = history.prompt
  const message = followUp?.message ?? input.opening
  const retrieval = [...new Set([message, input.topic])].join('\n')
  const media = materials.register(input.focus ?? [])
  const [matches, studyMaterials, available] = await Promise.all([
    search && catalog ? catalog.lookup(input.topic) : undefined,
    materials.lookup(retrieval, tutorPassageLimits.initial),
    materials.available(),
  ])
  const assigned = input.source.kind === 'practice' || (!studyMaterials.length && input.source.kind === 'learning')
    ? await materials.assignedPassages() : []
  const passages = [...new Map([...media, ...assigned, ...studyMaterials].map(passage => [passage.number, passage])).values()]
  if (input.stillAvailable && !await input.stillAvailable()) return input.contextChanged ? expired() : unavailable()
  if (!await materials.stillAccessible(history.previous.materials)) return expired()

  const { board } = input
  const generatedImages: string[] = []
  const keep = board?.storeImage
  const storeImage = keep && (async (bytes: Uint8Array) => {
    const id = newId()
    if (!await keep(id, bytes)) return
    generatedImages.push(id)
    return id
  })
  const images = tutorImages(c, storeImage)
  const canvas = board ? boardTools(board.items, board.selection, onText, { generatedImages, recording: board.recording }) : undefined
  const searchable = available || passages.length ? materials : undefined
  if (!await active.start()) return (await reauthorize(c, operation)).response ?? denied(c)
  open()
  let raw: TutorReply
  try {
    raw = await explainWithTutor(learner, {
      instructions: tutorInstructions({
        kind: tutorPurpose(input), language: input.locale.name, guide: input.teachingGuide, skills,
        catalog: !!catalog, materials: !!searchable, practice: !!practice, images: !!images, drawing: !!canvas,
      }),
      context: input.context,
      history: followUp?.history ?? [],
      message,
      turnData: {
        ...input.turnData,
        ...(matches && { practiceQuestions: matches }),
        ...(passages.length && { studyMaterials: passages }),
      },
      image: input.image,
      maxTokens: canvas ? tutorLimits.drawingReplyTokens : tutorLimits.replyTokens,
      onText, signal: active.signal, claimSteers: active.claim, seal: active.seal, checkStop: active.checkStop,
      beforeRequest: async () => {
        await active.checkStop()
        const access = await reauthorize(c, operation)
        if (access.response) throw new TutorRunEnded(access.response)
        if (input.stillAvailable && !await input.stillAvailable()) throw new TutorRunEnded(input.contextChanged ? expired() : unavailable())
      },
    }, { skills, canvas, catalog, practice, images, materials: searchable, trace })
  } catch (error) {
    if (error instanceof TutorRunEnded) return error.response
    throw error
  }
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

/** A reply as stored: within `storedReplyChars`, and without generated images, only the fact that the reply had them. */
export function storedTutorReply(reply: TutorReply): TutorReply {
  const { images, ...stored } = reply
  const bounded = { ...stored, explanation: reply.explanation.slice(0, tutorLimits.storedReplyChars) }
  return images?.length ? { ...bounded, omittedInlineImages: true } : bounded
}

export function conversationReply(reply: TutorReply, turnId: string, matches?: QuestionMatch[]) {
  const result: TutorConversationReply = { ...reply, turnId }
  return matches ? { ...result, matches } : result
}
