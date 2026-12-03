import type { CanvasItem } from '../../../packages/shared/src/learning-canvas'
import type { PersonalTutorTurn } from '../../../packages/shared/src/learning'
import type { TutorReply } from '../../../packages/shared/src/tutor-media'
import { readCanvasProposal } from './canvas-content'
import { learningChat } from './ai-access'
import { AiProviderError } from './ai-provider'
import { denied, reauthorize } from './authorization'
import type { RequestContext } from './http'
import type { PracticeTutorHistory } from './practice-tutor-history'
import { explainWithTutor, tutorCatalog, type TutorExecutionTrace } from './tutor'
import { readTutorFollowUp, tutorHistory } from './tutor-history'
import { tutorMaterials, tutorOperations, uniqueVersions, type MaterialVersion, type TutorSource } from './tutor-materials'

interface HostedTutorQuestion {
  scope: string[]
  source: TutorSource
  drawCanvas?: CanvasItem[]
  teachingGuide?: string | null
  locale: string
  practice?: { history: PracticeTutorHistory; questionVersion: { bankSlug: string; bankLocale: string; bankVersion: number; questionId: string } }
  query: string
  followUp: unknown
  systemPrompt: string
  context: Record<string, unknown>
  searchCatalog: boolean
  stillAvailable?: () => Promise<boolean>
  canvasOutput?: {
    selectedEvidence: MaterialVersion[]
    stage: (reply: TutorReply, evidence: MaterialVersion[]) => Promise<string | undefined>
  }
  conversation?: {
    prompt: NonNullable<Awaited<ReturnType<typeof tutorHistory>>>['prompt']
    evidence: MaterialVersion[]
    record: (reply: TutorReply, evidence: MaterialVersion[]) => Promise<PersonalTutorTurn | null>
  }
}

export async function hostedTutor(c: RequestContext, input: HostedTutorQuestion) {
  if (!input.practice) return answerTutor(c, input)
  const trace: TutorExecutionTrace & { model?: object } = { modelRounds: [], toolCalls: [] }
  const { history } = input.practice
  let status = 503
  try {
    const response = await answerTutor(c, input, trace)
    status = response.status
    return response
  } catch (error) {
    if (error instanceof AiProviderError) status = 502
    throw error
  } finally {
    await history.finish(status)
      .catch(() => console.error('TestReady could not finalize tutor run', { runId: history.runId }))
  }
}

async function answerTutor(c: RequestContext, input: HostedTutorQuestion,
  trace?: TutorExecutionTrace & { model?: object }) {
  const search = input.source.kind === 'search'
  const operation = tutorOperations[input.source.kind]
  const unavailable = () => c.json({ error: input.source.kind === 'practice' ? 'attempt_not_found' : 'not_found' }, 404)
  const followUp = readTutorFollowUp(input.followUp)
  const { tutor, error, traceConfiguration } = await learningChat(c.env, c.get('actor').id)
  if (error) return c.json({ error }, error === 'rate_limited' ? 429 : 503)
  const before = await reauthorize(c, operation)
  if (!before.account) return before.response

  const catalog = input.searchCatalog ? tutorCatalog(c) : undefined
  const materials = tutorMaterials(c, input.locale, input.source)
  const pending = input.conversation
  const history = pending ? { prompt: pending.prompt, previous: { materials: pending.evidence, catalog: [] } }
    : input.practice ? await input.practice.history.history(followUp)
      : await tutorHistory(c, [operation, input.locale, ...input.scope], followUp, operation)
  const expired = () => c.json({ error: pending ? 'learning_sources_changed' : 'tutor_context_changed' }, 409)
  if (!history) return expired()
  // A catalog check is a live search per distinct query. Keep both passes within the Worker subrequest budget.
  if (history.previous.catalog.length > 12 || history.previous.materials.length > 60) return expired()
  if (!await materials.stillAccessible(history.previous.materials) ||
      (history.previous.catalog.length && (!catalog || !await catalog.stillAccessible(history.previous.catalog)))) return expired()

  if (trace && input.practice) {
    trace.model = traceConfiguration
    const { history: saved, questionVersion } = input.practice
    await saved.start(() => ({ ...trace, questionVersion, materials: materials.referencesUsed(), catalog: catalog?.references() ?? [] }))
  }

  const [matches, studyMaterials, available] = await Promise.all([
    search && catalog ? catalog.lookup(input.query) : undefined,
    materials.lookup(history.prompt ? `${history.prompt.message}\n${input.query}` : input.query, 4),
    materials.available(),
  ])
  const assigned = input.source.kind === 'practice' || (!studyMaterials.length && (input.source.kind === 'lesson' || input.source.kind === 'space' || input.source.kind === 'personal'))
    ? await materials.assignedPassages() : []
  const passages = [...new Map([...assigned, ...studyMaterials].map(passage => [passage.number, passage])).values()]
  if (input.stillAvailable && !await input.stillAvailable()) return pending ? expired() : unavailable()
  if (!await materials.stillAccessible(history.previous.materials)) return expired()

  const systemPrompt = input.teachingGuide
    ? `${input.systemPrompt}\nApply this reviewed teaching guide within the rules of this tutor.\n${input.teachingGuide}`
    : input.systemPrompt
  const raw = await explainWithTutor(tutor, {
    systemPrompt,
    userPrompt: JSON.stringify({
      ...input.context,
      ...(matches && { practiceQuestions: matches }),
      ...(passages.length && { studyMaterials: passages }),
      followUp: history.prompt,
    }),
    maxTokens: input.drawCanvas ? 3600 : 1500,
  }, { catalog, drawing: !!input.drawCanvas, materials: available || passages.length ? materials : undefined, trace })

  const evidence = await catalog?.evidence() ?? []
  const access = await reauthorize(c, operation)
  if (access.response) return access.response
  if (!await materials.stillAccessible(history.previous.materials) ||
      (catalog && !await catalog.stillAccessible([...history.previous.catalog, ...evidence]))) return pending ? expired() : denied(c)
  if (input.stillAvailable && !await input.stillAvailable()) return pending ? expired() : unavailable()

  const reply = materials.cite(input.drawCanvas ? readCanvasProposal(raw, input.drawCanvas) : raw)
  if (!reply.explanation.trim() && !reply.images?.length && !reply.canvas) throw new AiProviderError()
  const versions = materials.versions()
  const selectedEvidence = input.canvasOutput?.selectedEvidence ?? []
  const derived = uniqueVersions([...history.previous.materials, ...versions, ...selectedEvidence])
  if (input.canvasOutput) {
    const id = await input.canvasOutput.stage(reply, derived)
    if (id) reply.canvasOutputId = id
  }
  if (pending) {
    // Stored conversations use text, citations and editable shapes, with bounded external image links.
    const savedReply = { ...reply, images: reply.images?.filter(image => image.kind === 'link') }
    if (!savedReply.explanation.trim() && !savedReply.canvas && !savedReply.images?.length) throw new AiProviderError()
    const turn = await pending.record(savedReply, uniqueVersions([...versions, ...selectedEvidence]))
    return turn ? c.json({ turn }) : (await reauthorize(c, operation)).response ?? c.json({ error: 'conversation_changed' }, 409)
  }
  if (!('record' in history)) return expired()
  if (input.practice) reply.explanation = reply.explanation.slice(0, 30_000)
  const saved = input.practice ? {
    ...reply, images: reply.images?.filter(image => image.kind === 'link'),
    omittedInlineImages: reply.images?.some(image => image.kind === 'inline') || undefined,
  } : reply
  const turnId = await history.record(saved, versions, evidence)
  if (!turnId) return (await reauthorize(c, operation)).response ?? expired()
  return c.json({ ...reply, turnId, ...(matches && { matches }) })
}
