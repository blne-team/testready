import { Hono } from 'hono'
import { assistantJob, assistantLimits as limits, assistantNeeds, assistantQuestion, findLocale, requestBodyLimits, type AssistantChange, type AssistantEvent, type AssistantQuestion } from '@testready/shared'
import { heldSomewhere, takingExam, type Scope } from '../../access/access'
import { organizationRoute } from '../../access/routes'
import { routeCompletion } from '../../ai/text/learner-model'
import type { AppFetch } from '../../mcp/app-call'
import { badRequest, errorBody, fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idParam, notFound, parsed } from '../../platform/web/request'
import { enabledSkills } from '../../teaching/skills'
import { AssistantChanges } from '../conversations/changes'
import { readPlace, type PlaceContext } from './context'
import { conversations, pictures, toolContext } from '../conversations/acting'
import type { AskRefusal } from '../conversations/conversations'
import { assistantInstructions } from './instructions'
import { idsIn, knownLinks, withoutIds } from './links'
import { answer, type RunTrace } from './run'
import { assistantTools, changesSomething, skillTool } from './tools'
import { givesAway, questionsWaiting } from './waiting'

/** How a run ended: with the event that has its turn, or the error a page says. */
export type Outcome = { event: AssistantEvent } | { error: { error: string; status: number } }

/** What keeps a conversation's run going, and hands on what it says (`conversation-run.ts`). */
export interface Runs {
  /** The run that is here, whether it still goes on or not. */
  readonly run: string | null
  /** Carries out `work` as the run that answers `asked`, whether or not a page follows it. */
  start: (scope: Scope, conversation: string, asked: AssistantQuestion, about: { name?: string; model: object },
    work: (tell: (event: AssistantEvent) => void, stopped: AbortController) => Promise<Outcome>) => Promise<void>
  follow: (run: string) => ReadableStream<Uint8Array> | null
  stop: (run: string) => void
}

const refusalStatus = { not_found: 404, conversation_changed: 409, conversation_full: 409, conversation_limit: 409, assistant_busy: 409 } as const satisfies Record<AskRefusal, number>

/**
 * The routes a conversation's own object answers: asking in it, following its run and stopping it. The routes of the same
 * names in `routes.ts` hand their requests on to it.
 */
export function answeringRoutes(app: AppFetch, runs: Runs) {
  const routes = new Hono<App>()
  const route = organizationRoute(routes)
  /** The events of run `run`, as Server-Sent Events. */
  function follow(c: RequestContext, run: string) {
    const events = runs.follow(run)
    return events ? c.body(events, 200, { 'Content-Type': 'text/event-stream' }) : notFound(c)
  }

  route('GET', '/assistant/conversations/:id/run', 'member', 'organization', async c => {
    const { run } = runs
    return run && await conversations(c).owns(run) ? follow(c, run) : notFound(c)
  })
  route('POST', '/assistant/conversations/:id/runs/:run/stop', 'member', 'organization', async c => {
    const [store, run] = [conversations(c), idParam(c, 'run')]
    await store.stop(run)
    if (await store.owns(run)) runs.stop(run)
    return c.body(null, 204)
  })

  route('POST', '/assistant/conversations/:id/turns', 'member', 'organization', requestBodyLimit(requestBodyLimits.tools), async c => {
    const [id, question] = [idParam(c, 'id'), await parsed(c, assistantQuestion)]
    const locale = findLocale(question.locale) ?? badRequest()
    const [scope, store] = [c.get('scope'), conversations(c)]
    const before = await store.answered(id, question.id)
    if (before) return c.json(before)
    // Asked twice, it is answered once.
    if (runs.run === question.id && await store.owns(question.id)) return follow(c, question.id)
    if (await takingExam(scope)) return fail(c, 'assistant_paused', 403)
    const { place } = question
    const [held, slug] = await Promise.all([heldSomewhere(scope), scope.db.prepare('SELECT slug FROM organizations WHERE id = ?').bind(scope.organization).first<string>('slug')])
    const job = assistantJob(place)
    if (!assistantNeeds[job].some(needed => held.includes(needed))
      || (place.kind === 'lecture' && !await store.explains(place.lectureId))) return fail(c, 'not_allowed', 403)

    const pages = `#/o/${slug}`
    const acting = toolContext(app, c, pages)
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

    const trace: RunTrace = { model: learner.trace, rounds: [], tools: [] }
    const work: Parameters<Runs['start']>[4] = async (tell, stopped) => {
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
        ...assistantTools(acting, held, { run: question.id, sees: readsPictures, changes: new AssistantChanges(scope), changed, read: text => idsIn(text).forEach(found => known.add(found)), opened: found => sources.add(found) }),
        ...skills.length ? [skillTool(skills)] : [],
      ]
      const changes = changesSomething(held)
      const instructions = assistantInstructions({ systemPrompt: learner.systemPrompt, job, language: locale.name, changes, pages, guide, skills })
      trace.content = { instructions, page: here.page, question: question.question, steps: [] }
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
    }
    await runs.start(scope, id, question, { name: here.name, model: learner.trace }, (tell, stopped) => work(tell, stopped).catch(async error => {
      const failed = errorBody(c, error)
      await store.finish(question.id, failed.status, trace)
      return { error: failed }
    }))
    return follow(c, question.id)
  })
  return routes
}

/** The question as the model reads it: what the page holds and what they point at, as data, and then their words. */
const asked = ({ question, about }: AssistantQuestion, { page }: PlaceContext) =>
  `<page>\n${JSON.stringify(page).slice(0, limits.contextChars)}\n</page>\n${about ? `<points_at>\n${about}\n</points_at>\n` : ''}\n${question}`
