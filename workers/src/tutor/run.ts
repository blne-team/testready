import { z } from 'zod'
import {
  inlineTutorImage, newId, requestBodyLimits, tutorImageDataLimit, tutorLimits, tutorPassageLimits, type BoardProposal,
  type QuestionMatch, type TutorImage, type MaterialReference, type TutorReply, type TutorStreamEvent, type TutorTurn, type findLocale,
} from '@testready/shared'
import { AiLimitError, AiProviderError, errorBody, fail, requestBodyLimit } from '../platform/http'
import { generateImage, imageGenerationRefusal } from '../ai/capabilities'
import { routeCompletion, type LearnerModel } from '../ai/learner-model'
import { boardTools, type WorkingBoard } from './board-tools'
import { activeTutorRun } from './control'
import { learningAccess, liveAccount, savesConversations } from '../platform/access-sql'
import { denied, reauthorize } from '../platform/authorization'

import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { explainWithTutor, tutorInstructions, type TutorExecutionTrace, type TutorImageTool, type TutorPurpose, type TutorRunContent } from './agent'
import { tutorCatalog, tutorMistakes, type CatalogEvidence } from './catalog-tools'
import { tutorMaterials, tutorOperations, uniqueVersions, type Passage, type TutorSource } from './materials'
import { enabledTutorSkills } from './skills'

type TutorTurnResult = {
  reply: TutorReply
  materials: MaterialReference[]
  catalog: CatalogEvidence[]
  matches?: QuestionMatch[]
}

/**
 * The learner's board a question is asked on, which the tutor reads and draws on: its items as the tutor sees them, the
 * lesson's objects at their measured boxes when it is a lecture's, the learner's selection on it, and the evidence of the
 * tutor items kept on it, which what the tutor draws there also rests on. An image the tutor generates is stored with the
 * board (`storeImage`) so it can place it, and what it proposes is staged there (`stage`), the proposal's one record,
 * which the reply names.
 */
interface TutorBoard extends WorkingBoard {
  evidence: MaterialReference[]
  storeImage(id: string, bytes: Uint8Array): Promise<boolean>
  /** Stages the proposal on the board, resting on `evidence`; its id, or undefined when the board is out of reach. */
  stage(proposal: BoardProposal, evidence: MaterialReference[]): Promise<string | undefined>
}

/**
 * A question for the tutor in one conversation. Its kind supplies the source, context and checks; the conversation store
 * supplies the message, the earlier turns and the evidence they relied on, and records the answered turn with the run that
 * answered it, where the kind's rule decides whether what the turn rests on is still in the learner's reach.
 */
export interface HostedTutorQuestion {
  /** The conversation the question is asked in, which the run's controls name. */
  conversationId: string
  /** This turn's question, or the request the tutor answers on the learner's behalf. */
  message: string
  /** The earlier turns that go with the question, oldest first. */
  history: TutorTurn[]
  /** The material versions the earlier turns relied on, which a proposal on the board rests on with this turn's. */
  earlier: MaterialReference[]
  /** Records the answered turn and returns what the learner receives, or the refusal when it was not recorded. */
  record(run: TutorRun, result: TutorTurnResult): Promise<object | Response>
  /** Details of what the question is about, kept in the run's trace. */
  traceDetail?: object
  source: TutorSource
  /** The board the question is asked on, which turns the board tools on. */
  board?: TutorBoard
  teachingGuide?: string | null
  /** The learner's interface language, which the reply is written in. */
  locale: NonNullable<ReturnType<typeof findLocale>>
  /** What the conversation is about, added to the learner's message to retrieve passages and related questions. */
  topic: string
  /** An image the learner attached, read with `tutorImageField`. */
  image?: TutorImageInput
  /** Data that stays the same for the whole conversation, such as the lecture or the answered question. */
  context?: Record<string, unknown>
  /** Data about this turn only, such as the board as the learner sees it. */
  turnData?: Record<string, unknown>
  /** Passages of what the learner is looking at as they ask, such as a material page. */
  focus?: Passage[]
  searchCatalog: boolean
  /**
   * Whether what the question was prepared from is unchanged, checked before each model request so a run whose context
   * changed stops early; the recorded turn is decided by the kind's `readable` rule alone.
   */
  stillAvailable?: () => Promise<boolean>
}

/** An image a learner attaches to a tutor question: an inline raster image, as its media type and base64 data. */
export const tutorImageField = z.string().transform((value, context) =>
  inlineTutorImage(value) ?? (context.addIssue({ code: 'custom', message: 'Not an inline raster image' }), z.NEVER))
type TutorImageInput = z.output<typeof tutorImageField>

/** A tutor request: the question and its context, plus one inline image. */
export const tutorRequestLimit = requestBodyLimit(tutorImageDataLimit + requestBodyLimits.tools, 'tutor_request_too_large')
/** A learning-tool request without an image, such as a generation request or a tutor report. */
export const toolsRequestLimit = requestBodyLimit(requestBodyLimits.tools)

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

/** SQL that keeps `value`, the run's content, only when the run's learner allows saving AI conversations. */
const consentedContent = (user: string, value: string) => `CASE WHEN ${savesConversations(user)} THEN ${value} END`

/**
 * A tutor run's record in `tutor_runs`, of every kind: its model, tools, retrieval references and status, for evaluation.
 * It starts when the model is about to answer and is finalized once: with the turn it answered (`commit`), or with the
 * status the run ended with (`finish`).
 */
export interface TutorRun {
  id: string
  start(capture: () => object): Promise<void>
  /**
   * Runs `statements`, which record the run's turn (the `tutor_turns` row with the run's id), in the batch that finalizes
   * the run as answered: whether they recorded the turn (otherwise the run stays open), with each statement's result.
   */
  commit(statements: D1PreparedStatement[]): Promise<{ recorded: boolean; results: D1Result[] }>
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
      WHERE id = ?4${answered ? ' AND EXISTS (SELECT 1 FROM tutor_turns WHERE id = ?4)' : ''}`)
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
    async commit(statements) {
      const results = await DB.batch([...statements, finalize(200, true)])
      committed = results.at(-1)!.meta.changes === 1
      return { recorded: committed, results: results.slice(0, -1) }
    },
    async finish(status) {
      if (capture && !committed) await finalize(status, false).run()
    },
  }
}

/**
 * Image generation for one reply, when the site has an image provider and the learner may use it. With `store`,
 * each image is also kept with the board and its id returned, so the tutor can place it there.
 */
async function tutorImages(c: RequestContext, store?: (id: string, bytes: Uint8Array) => Promise<boolean>): Promise<(TutorImageTool & { attached: TutorImage[] }) | undefined> {
  if (await imageGenerationRefusal(c)) return undefined
  const attached: TutorImage[] = []
  return {
    attached,
    async generate(prompt, abortSignal) {
      if (attached.length >= tutorLimits.imagesPerReply) return { error: 'This reply already has the maximum number of images.' }
      const image = await generateImage(c, prompt, abortSignal, store)
      if (image === 'rate_limited') return { error: 'Image generation is rate limited. Answer without a new image.' }
      if (typeof image === 'string') return { error: 'Image generation is not available. Answer without a new image.' }
      attached.push({ src: image.src, alt: prompt.slice(0, tutorLimits.imageAltChars) })
      if (!store) return { attached: attached.length }
      return image.stored ? { attached: attached.length, image: image.id } : { error: 'The board has no room for another image; the image is shown with the reply.' }
    },
  }
}

/**
 * Answers a tutor request. An active run sends text and board changes as Server-Sent Events, then one `reply` or `error`. A run continues when the learner disconnects, so its turn is
 * recorded and a retry of the same submission can replay it.
 */
export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  const run = tutorRun(c, input.source.kind, input.locale.code, input.traceDetail)
  const active = activeTutorRun(c, run.id, input.source.kind, input.conversationId)
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  async function answer(onText: (event: TutorStreamEvent) => void, open: () => void) {
    const learner = await routeCompletion(c)
    if ('response' in learner) return learner.response
    let status = 503
    try {
      const response = await answerTutor(c, input, learner, run, trace, active, onText, open)
      status = response.status
      return response
    } catch (error) {
      if (active.signal.aborted) {
        status = 409
        return fail(c, 'tutor_stopped', 409)
      }
      if (error instanceof AiLimitError) status = error.status
      else if (error instanceof AiProviderError) status = 502
      throw error
    } finally {
      await Promise.all([
        active.close().catch(error => console.error('TestReady could not close active tutor run', error)),
        run.finish(status).catch(error => console.error('TestReady could not finalize tutor run', error)),
      ])
    }
  }
  return streamTutor(c, run.id, answer)
}

/** Streams an active tutor run. Preparation errors keep their HTTP status and JSON body. */
async function streamTutor(c: RequestContext, id: string,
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
  const result = run(event => send('proposal' in event ? 'proposal' : 'reset' in event ? 'reset' : 'text', event), open)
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

  const catalog = input.searchCatalog ? tutorCatalog(c) : undefined
  const materials = tutorMaterials(c, input.source)
  const mistakes = tutorMistakes(c)
  const skills = await enabledTutorSkills(c.env.DB)
  const expired = () => fail(c, 'tutor_context_changed', 409)
  const { message, board } = input

  trace.model = learner.trace
  await run.start(() => ({ ...trace, materials: materials.referencesUsed(), catalog: catalog?.references() ?? [] }))

  const retrieval = [...new Set([message, input.topic])].join('\n')
  const focus = materials.register(input.focus ?? [])
  const [matches, studyMaterials, available] = await Promise.all([
    search && catalog ? catalog.lookup(input.topic) : undefined,
    materials.lookup(retrieval, tutorPassageLimits.initial),
    materials.available(),
  ])
  const assigned = input.source.kind === 'practice' || (!studyMaterials.length && input.source.kind === 'learning')
    ? await materials.assignedPassages() : []
  const passages = [...new Map([...focus, ...assigned, ...studyMaterials].map(passage => [passage.number, passage])).values()]
  if (input.stillAvailable && !await input.stillAvailable()) return expired()

  const generatedImages: string[] = []
  const storeImage = board && (async (id: string, bytes: Uint8Array) => {
    if (!await board.storeImage(id, bytes)) return false
    generatedImages.push(id)
    return true
  })
  const images = board?.newPage ? undefined : await tutorImages(c, storeImage)
  const drawing = board ? boardTools(board, input.locale.code, onText, generatedImages) : undefined
  const searchable = available || passages.length ? materials : undefined
  if (!await active.start()) return (await reauthorize(c, operation)).response ?? denied(c)
  open()
  let raw: TutorReply
  try {
    raw = await explainWithTutor(learner, {
      instructions: tutorInstructions({
        systemPrompt: learner.systemPrompt, kind: tutorPurpose(input), language: input.locale.name, guide: input.teachingGuide, skills,
        catalog: !!catalog, materials: !!searchable, mistakes: !!mistakes, images: !!images, drawing: drawing?.instructions,
      }),
      context: input.context,
      history: input.history,
      message,
      turnData: {
        ...input.turnData,
        ...(matches && { practiceQuestions: matches }),
        ...(passages.length && { studyMaterials: passages }),
      },
      image: input.image,
      maxTokens: drawing ? tutorLimits.drawingReplyTokens : tutorLimits.replyTokens,
      onText, signal: active.signal, claimSteers: active.claim, seal: active.seal, checkStop: active.checkStop,
      beforeRequest: async () => {
        await active.checkStop()
        const access = await reauthorize(c, operation)
        if (access.response) throw new TutorRunEnded(access.response)
        if (input.stillAvailable && !await input.stillAvailable()) throw new TutorRunEnded(expired())
      },
    }, { skills, drawing, catalog, mistakes, images, materials: searchable, trace })
  } catch (error) {
    if (error instanceof TutorRunEnded) return error.response
    throw error
  }
  if (images?.attached.length) raw.images = images.attached

  const evidence = await catalog?.evidence() ?? []
  const access = await reauthorize(c, operation)
  if (access.response) return access.response
  if (mistakes && !await mistakes.stillAccessible()) return expired()

  const reply = materials.cite(raw)
  const versions = uniqueVersions([...materials.versions(), ...board?.evidence ?? []])
  // What the tutor drew is staged on the board, its one record, resting on every source the conversation used.
  const drawn = drawing?.proposal()
  const proposed = board && drawn && (drawn.shapes.length || drawn.updates.length) ? drawn : undefined
  const proposalId = proposed && await board!.stage(proposed, uniqueVersions([...input.earlier, ...versions]))
  if (proposed && !proposalId) return expired()
  const answered: TutorReply = proposalId ? { ...reply, proposalId, proposal: proposed } : reply
  if (board?.newPage && !proposalId) answered.pageNotCreated = true
  if (!answered.explanation.trim() && !answered.images?.length && !answered.proposal) throw new AiProviderError()
  const response = await input.record(run, { reply: answered, materials: versions, catalog: evidence, matches })
  if (response instanceof Response) return response
  return c.json(response)
}

/**
 * A reply as stored: within `storedReplyChars`, without generated images, only the fact that the reply had them, and
 * without its proposal, which the board keeps and the reply names.
 */
export function storedTutorReply(reply: TutorReply): Omit<TutorReply, 'proposal'> {
  const { images, proposal: _proposal, ...stored } = reply
  const bounded = { ...stored, explanation: reply.explanation.slice(0, tutorLimits.storedReplyChars) }
  return images?.length ? { ...bounded, omittedInlineImages: true } : bounded
}
