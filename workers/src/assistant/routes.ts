import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { assistantJob, assistantLimits as limits, assistantNeeds, assistantQuestion, findLocale, requestBodyLimits, type AssistantChange, type AssistantEvent, type AssistantQuestion } from '@testready/shared'
import { heldSomewhere, takingExam } from '../access/access'
import { organizationRoute } from '../access/routes'
import { routeCompletion } from '../ai/learner-model'
import { agentCalls, type AppFetch } from '../mcp/app-call'
import { badRequest, errorBody, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { sessionToken } from '../platform/identity'
import { idParam, keysetCursor, notFound, numberParam, parsed } from '../platform/request'
import { fileUse } from '../learning/stored-file-uses'
import { storedFiles, wholeUpload } from '../platform/stored-objects'
import { ConversationPictures } from '../tutor/conversation-pictures'
import { enabledSkills } from '../tutor/skills'
import { readPlace, type PlaceContext } from './context'
import { Conversations, type AskRefusal } from './conversations'
import { AssistantChanges } from './changes'
import { assistantInstructions } from './instructions'
import { idsIn, knownLinks, withoutIds } from './links'
import { answer, type RunTrace } from './run'
import { writeDown } from './speech'
import { assistantTools, changesSomething, runShared, skillTool } from './tools'
import { givesAway, questionsWaiting } from './waiting'

const refusalStatus = { not_found: 404, conversation_changed: 409, conversation_full: 409, conversation_limit: 409, assistant_busy: 409 } as const satisfies Record<AskRefusal, number>
const conversations = (c: RequestContext) => new Conversations(c.get('scope'))
const pictures = (c: RequestContext) => new ConversationPictures(c, fileUse)
/** Why someone may not say or show it anything now: they have no assistant on any page, or it sleeps. */
async function unheard(c: RequestContext) {
  const [held, exam] = await Promise.all([heldSomewhere(c.get('scope')), takingExam(c.get('scope'))])
  if (!Object.values(assistantNeeds).flat().some(needed => held.includes(needed))) return fail(c, 'not_allowed', 403)
  return exam ? fail(c, 'assistant_paused', 403) : null
}

/**
 * The assistant (design/platform/assistant.md): a member's own conversations, and asking in them. It is a person's, so no
 * agent reaches it, and it sleeps while they have a timed exam running. Its tools are requests to the same API, made by
 * `app` in the person's own session, so they meet the access rule like any page.
 */
export function assistantRoutes(app: AppFetch) {
  const routes = new Hono<App>()
  const route = organizationRoute(routes)
  /** What a tool acts with: the person's own session, in the organization of the address. */
  function context(c: RequestContext, pages = '') {
    const place = { organization: c.get('scope').organization, session: sessionToken(c), person: true } as const
    return { env: c.env, calls: agentCalls(app, c.env, c.executionCtx as ExecutionContext, place), place, pages }
  }

  route('GET', '/assistant/conversations', 'member', 'organization', async c => c.json(await conversations(c).page(keysetCursor(c.req.query('cursor')))))
  route('GET', '/assistant/conversations/:id', 'member', 'organization', async c => {
    const before = c.req.query('before')
    const page = await conversations(c).read(idParam(c, 'id'), before === undefined ? Number.MAX_SAFE_INTEGER : numberParam(before, 1))
    return page ? c.json(page) : notFound(c)
  })
  route('DELETE', '/assistant/conversations/:id', 'member', 'organization', async c => {
    const shown = await conversations(c).remove(idParam(c, 'id'))
    if (!shown) return notFound(c)
    await storedFiles(c).discard(shown)
    return c.body(null, 204)
  })
  route('PUT', '/assistant/pictures/:id', 'member', 'organization', wholeUpload, async c => await unheard(c) ?? pictures(c).upload(idParam(c, 'id')))
  route('GET', '/assistant/pictures/:id', 'member', 'organization', c => pictures(c).serve(idParam(c, 'id')))
  route('POST', '/assistant/speech', 'member', 'organization', requestBodyLimit(limits.spokenBytes), async c => await unheard(c) ?? writeDown(c))
  route('POST', '/assistant/runs/:id/stop', 'member', 'organization', async c => {
    await conversations(c).stop(idParam(c, 'id'))
    return c.body(null, 204)
  })

  /** The person carries out what the assistant proposed. It is their own act, as if they had done it on its page. */
  route('POST', '/assistant/changes/:id/press', 'member', 'organization', async c => {
    const [id, changes] = [idParam(c, 'id'), new AssistantChanges(c.get('scope'))]
    const waiting = await changes.waiting(id)
    // Taken before it is carried out, so that two presses do it once.
    const taken = waiting && await changes.move(id, 'waiting', 'done')
    if (!taken) return fail(c, 'management_conflict', 409)
    const { status, body } = await runShared(context(c), waiting.tool, waiting.input)
    if (status < 400) return c.json(taken)
    await changes.move(id, 'done', 'waiting')
    return c.json(body as object, status as ContentfulStatusCode)
  })
  route('POST', '/assistant/changes/:id/decline', 'member', 'organization', async c => {
    const declined = await new AssistantChanges(c.get('scope')).move(idParam(c, 'id'), 'waiting', 'declined')
    return declined ? c.json(declined) : fail(c, 'management_conflict', 409)
  })
  route('POST', '/assistant/changes/:id/undo', 'member', 'organization', async c => {
    const undone = await new AssistantChanges(c.get('scope')).undo(idParam(c, 'id'), context(c).calls)
    return undone && undone !== 'moved' ? c.json(undone) : fail(c, 'management_conflict', 409)
  })

  route('POST', '/assistant/conversations/:id/turns', 'member', 'organization', requestBodyLimit(requestBodyLimits.tools), async c => {
    const [id, question] = [idParam(c, 'id'), await parsed(c, assistantQuestion)]
    const locale = findLocale(question.locale) ?? badRequest()
    const [scope, store] = [c.get('scope'), conversations(c)]
    const before = await store.answered(id, question.id)
    if (before) return c.json(before)
    if (await takingExam(scope)) return fail(c, 'assistant_paused', 403)
    const { place } = question
    const [held, slug] = await Promise.all([heldSomewhere(scope), scope.db.prepare('SELECT slug FROM organizations WHERE id = ?').bind(scope.organization).first<string>('slug')])
    const job = assistantJob(place)
    if (!assistantNeeds[job].some(needed => held.includes(needed))
      || (place.kind === 'lecture' && !await store.explains(place.lectureId))) return fail(c, 'not_allowed', 403)

    const pages = `#/o/${slug}`
    const acting = context(c, pages)
    const here = await readPlace(acting.calls, place)
    if (!here) return notFound(c)
    const learner = await routeCompletion(c)
    if ('response' in learner) return learner.response
    const readsPictures = learner.hosted.model.input.includes('image')
    if (question.picture && !readsPictures) return fail(c, 'ai_no_pictures', 400)
    const picture = question.picture ? (await pictures(c).read([question.picture])).get(question.picture) : undefined
    if (question.picture && !picture) return notFound(c)
    const refused = await store.begin(id, question, job, learner.trace)
    if (refused) return fail(c, refused, refusalStatus[refused])

    return stream(c, question.id, async (tell, stopped) => {
      const [turns, guide, skills] = await Promise.all([store.history(id), here.learningId ? store.guide(here.learningId) : null, enabledSkills(scope)])
      const earlier = readsPictures ? await pictures(c).read(turns.flatMap(turn => turn.picture ?? []).slice(-limits.historyPictures)) : new Map<string, never>()
      const history = turns.map(turn => {
        const seen = turn.picture ? earlier.get(turn.picture) : undefined
        return { question: turn.picture && !seen ? `${turn.question}\n(They showed a picture with this, which you no longer see.)` : turn.question, picture: seen, reply: turn.reply }
      })
      const known = new Set(idsIn(JSON.stringify(place) + JSON.stringify(here.page)))
      for (const turn of history) for (const found of idsIn(turn.reply)) known.add(found)
      const sources = new Set(here.sources)
      const made = new Map<string, AssistantChange>()
      const changed = (change: AssistantChange) => {
        made.set(change.id, change)
        if (change.item) known.add(change.item.id)
        tell({ change })
      }
      const offered = [
        ...assistantTools(acting, held, { run: question.id, changes: new AssistantChanges(scope), changed, read: text => idsIn(text).forEach(found => known.add(found)), opened: found => sources.add(found) }),
        ...skills.length ? [skillTool(skills)] : [],
      ]
      const changes = changesSomething(held)
      const instructions = assistantInstructions({ systemPrompt: learner.systemPrompt, job, language: locale.name, changes, pages, guide, skills })
      const trace: RunTrace = { model: learner.trace, rounds: [], tools: [], content: { instructions, page: here.page, question: question.question, steps: [] } }
      try {
        const waiting = await questionsWaiting(c, place, here.stops ?? [])
        /** While a question waits, what is said is held back until it is known to give nothing away. */
        const quietly = (event: AssistantEvent) => { if ('tool' in event) tell(event) }
        const run = { instructions, tools: offered, bounds: changes ? limits.work : limits.talk, tell: waiting.length ? quietly : tell, signal: stopped.signal, async mayGoOn() { if (!await store.goesOn(question.id)) stopped.abort() } }
        let reply = await answer(learner, { ...run, history, question: asked(question, here), picture }, trace)
        if (waiting.some(item => givesAway(reply, item))) {
          trace.withheld = 1
          reply = await answer(learner, { ...run, history: [...history, { question: asked(question, here), picture, reply }], question: 'That gives the answer away, so they will not see it. In three sentences at most, say what to think about, without the result or any step that shows it.' }, trace)
          if (waiting.some(item => givesAway(reply, item))) {
            await store.finish(question.id, 409, { ...trace, withheld: 2 })
            return { error: { error: 'assistant_gave_away', status: 409 } }
          }
        }
        const kept = await store.keep(id, question, here.name, withoutIds(knownLinks(reply, known, pages)), [...sources].slice(0, limits.sources), trace)
        return kept ? { event: kept } : { error: { error: 'assistant_stopped', status: 409 } }
      } catch (error) {
        // What it changed stays in sight, with a turn that says no more.
        if (made.size) {
          const kept = await store.keep(id, question, here.name, '', [...sources].slice(0, limits.sources), trace)
          if (kept) return { event: kept }
        }
        const failed = stopped.signal.aborted ? { error: 'assistant_stopped' as const, status: 409 as const } : errorBody(c, error)
        await store.finish(question.id, failed.status, trace)
        return { error: failed }
      }
    }, () => store.goesOn(question.id))
  })
  return routes
}

/** The question as the model reads it: what the page holds and what they point at, as data, and then their words. */
const asked = ({ question, about }: AssistantQuestion, { page }: PlaceContext) =>
  `<page>\n${JSON.stringify(page).slice(0, limits.contextChars)}\n</page>\n${about ? `<points_at>\n${about}\n</points_at>\n` : ''}\n${question}`

type Outcome = { event: AssistantEvent } | { error: { error: string; status: number } }

/**
 * Sends a run as Server-Sent Events as it goes. When the page goes away the run goes on, so that its answer is there on
 * return, unless they had stopped it: that is what `goesOn` is then asked.
 */
function stream(c: RequestContext, run: string, work: (tell: (event: AssistantEvent) => void, stopped: AbortController) => Promise<Outcome>, goesOn: () => Promise<boolean>) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const [writer, encoder, stopped] = [writable.getWriter(), new TextEncoder(), new AbortController()]
  let gone = false
  function left() {
    if (gone) return
    gone = true
    c.executionCtx.waitUntil(goesOn().then(on => { if (!on) stopped.abort() }, error => console.error('TestReady could not tell whether a run was stopped', { run, error: String(error) })))
  }
  writer.closed.catch(left)
  const send = (name: 'event' | 'error', data: unknown) => {
    if (!gone) writer.write(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)).catch(left)
  }
  c.executionCtx.waitUntil(work(event => send('event', event), stopped)
    .then(outcome => 'event' in outcome ? send('event', outcome.event) : send('error', outcome.error))
    .catch(error => {
      console.error('TestReady assistant run failed', { run, error: error instanceof Error ? error.message : String(error) })
      send('error', errorBody(c, error))
    })
    .finally(() => writer.close().catch(() => undefined)))
  return c.body(readable, 200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
}
