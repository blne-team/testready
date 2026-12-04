import type { CanvasItem } from '../../../packages/shared/src/learning-canvas'
import type { QuestionMatch } from '../../../packages/shared/src/saas'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { tutorImageDataLimit, tutorImageSource, type TutorConversationReply, type TutorReply } from '../../../packages/shared/src/tutor-media'
import { readCanvasProposal } from './canvas-content'
import { learningChat } from './ai-access'
import { AiProviderError } from './ai-provider'
import { learningAccess, liveAccount } from './access-sql'
import { denied, reauthorize } from './authorization'
import { digest } from './digest'
import type { RequestContext } from './http'
import { SESSION_COOKIE } from './identity'
import { explainWithTutor, tutorCatalog, tutorPracticeRecord, type TutorExecutionTrace } from './tutor'
import type { CatalogEvidence, TutorContext, tutorPrompt } from './tutor-history'
import { tutorMaterials, tutorOperations, uniqueVersions, type MaterialVersion, type TutorMediaPassage, type TutorSource } from './tutor-materials'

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

const runRetention = 30 * 24 * 60 * 60 * 1000

// Records metadata about non-Practice tutor runs (models, tools, retrieval references, status) for evaluation.
function tutorRun(c: RequestContext, kind: Exclude<TutorSource['kind'], 'practice'>) {
  const id = crypto.randomUUID()
  const startedAt = Date.now()
  let capture: (() => object) | undefined
  return {
    async start(observe: () => object) {
      capture = observe
      const session = await digest(getCookie(c, SESSION_COOKIE)!)
      await c.env.DB.prepare(`INSERT INTO tutor_runs (id, user_id, kind, started_at, expires_at, trace)
        SELECT ?3, ?1, ?4, ?5, ?6, ?7 WHERE ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}`)
        .bind(c.get('actor').id, session, id, kind, startedAt, startedAt + runRetention, JSON.stringify(observe())).run()
    },
    async finish(status: number) {
      if (!capture) return
      await c.env.DB.prepare('UPDATE tutor_runs SET status = ?, trace = ? WHERE id = ?')
        .bind(status, JSON.stringify({ ...capture(), elapsedMs: Date.now() - startedAt }), id).run()
    },
  }
}

export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  if (!input.trace && input.source.kind !== 'practice') input = { ...input, trace: tutorRun(c, input.source.kind) }
  if (!input.trace) return answerTutor(c, input)
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  const { trace: lifecycle } = input
  let status = 503
  try {
    const response = await answerTutor(c, input, trace)
    status = response.status
    return response
  } catch (error) {
    if (error instanceof AiProviderError) status = 502
    throw error
  } finally {
    await lifecycle.finish(status).catch(() => console.error('TestReady could not finalize tutor run'))
  }
}

async function answerTutor(c: RequestContext, input: HostedTutorQuestion,
  trace?: TutorExecutionTrace & { model?: object }) {
  const search = input.source.kind === 'search'
  const operation = tutorOperations[input.source.kind]
  const unavailable = () => c.json({ error: input.source.kind === 'practice' ? 'attempt_not_found' : 'not_found' }, 404)
  const image = tutorImageSource(input.image)
  if (input.image !== undefined && image?.kind !== 'inline') return c.json({ error: 'invalid_tutor_image' }, 400)
  const { tutor, error, traceConfiguration } = await learningChat(c.env, c.get('actor').id)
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

  if (trace && input.trace) {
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
  const raw = await explainWithTutor(tutor, {
    systemPrompt,
    image: image?.src,
    userPrompt: JSON.stringify({
      ...input.context,
      ...(matches && { practiceQuestions: matches }),
      ...(passages.length && { studyMaterials: passages }),
      followUp: history.prompt,
    }),
    maxTokens: input.drawCanvas ? 3600 : 1500,
  }, { catalog, practice, drawing: !!input.drawCanvas, materials: available || passages.length ? materials : undefined, trace })
    .catch(error => {
      if (image && error instanceof AiProviderError && [400, 415, 422].includes(error.status ?? 0)) return null
      throw error
    })
  if (!raw) return c.json({ error: 'tutor_image_rejected' }, 422)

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
