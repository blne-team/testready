import { DurableObject } from 'cloudflare:workers'
import { Hono } from 'hono'
import { assistantLimits as limits, type AssistantChange, type AssistantEvent, type AssistantQuestion } from '@testready/shared'
import type { Scope } from '../../access/access'
import type { AppFetch } from '../../mcp/app-call'
import { apiBase } from '../../platform/web/auth-endpoints'
import type { App, Bindings } from '../../platform/web/http'
import { answerError } from '../../platform/web/request'
import { answeringRoutes, type Outcome, type Runs } from './answering'
import { Conversations } from '../conversations/conversations'

/** The object of conversation `id` in the organization, where its answers are made. */
export const conversationRun = (env: Bindings, organization: string, id: string) => env.CONVERSATION_RUNS.getByName(`${organization}/${id}`)

/** What is on disk while a run goes on: enough to end it, should the object be started again. The person's session is here as its digest alone. */
interface Kept { organization: string; session: string; conversation: string; asked: AssistantQuestion; name?: string; model: object }
/** The run in memory: what a page that comes to it is told first, and the pages that follow it. */
interface Live {
  asked: AssistantQuestion
  text: string
  tool: string | null
  changes: Map<string, AssistantChange>
  end?: Outcome
  began: number
  stopped: AbortController
  pages: Set<WritableStreamDefaultWriter<Uint8Array>>
}

const encoder = new TextEncoder()
const sent = (name: 'event' | 'error', data: unknown) => encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
const endOf = (end: Outcome) => 'event' in end ? sent('event', end.event) : sent('error', end.error)

/**
 * Where a conversation's answers are made: one object for each, so that an answer goes on when the page that asked is
 * closed, which a Worker's request does not (design/platform/assistant-runs.md). A conversation has one run at a time. It
 * is held in memory, for any page of its member to follow, and a run whose object was started again meanwhile ends there.
 */
export const conversationRuns = (app: AppFetch) => class ConversationRun extends DurableObject<Bindings> implements Runs {
  live?: Live
  /** The lost run that is being ended, once for all who wait for it. */
  ending?: Promise<void>
  readonly execution = { waitUntil: (work: Promise<unknown>) => this.ctx.waitUntil(work), passThroughOnException() {}, props: {} }
  /** The routes of the application that the object answers itself. They admit the person as every route does. */
  readonly routes = new Hono<App>().basePath(apiBase).route('/', answeringRoutes(app, this)).onError(answerError)

  async fetch(request: Request) {
    const answered = this.endLost().then(() => this.routes.fetch(request, this.env, this.execution))
    // A run that was begun is carried out, also when its page leaves at that moment.
    this.ctx.waitUntil(answered)
    return answered
  }

  async start({ db: _db, ...scope }: Scope, conversation: string, asked: AssistantQuestion, { name, model }: Pick<Kept, 'name' | 'model'>, work: Parameters<Runs['start']>[4]) {
    const live: Live = { asked, text: '', tool: null, changes: new Map(), began: Date.now(), stopped: new AbortController(), pages: new Set() }
    this.live = live
    await Promise.all([this.ctx.storage.put<Kept>('run', { ...scope, conversation, asked, name, model }), this.ctx.storage.setAlarm(live.began + limits.runWatchMs)])
    this.ctx.waitUntil(work(event => this.tell(live, event), live.stopped).catch((error): Outcome => {
      console.error('TestReady assistant run failed', { run: asked.id, error: String(error) })
      return { error: { error: 'internal_error', status: 500 } }
    }).then(async end => {
      live.end = end
      for (const page of live.pages) {
        page.write(endOf(end)).catch(() => undefined)
        page.close().catch(() => undefined)
      }
      live.pages.clear()
      // One that began since has its own.
      if (this.live === live) await this.forget()
    }))
  }

  private tell(live: Live, event: AssistantEvent) {
    if ('text' in event) [live.text, live.tool] = [live.text + event.text, null]
    else if ('restart' in event) live.text = ''
    else if ('tool' in event) live.tool = event.tool
    else if ('change' in event) live.changes.set(event.change.id, event.change)
    for (const page of live.pages) page.write(sent('event', event)).catch(() => live.pages.delete(page))
  }

  /** The run's events: what came of it so far, and then the rest as it comes. Null when it is not here. */
  follow(run: string) {
    const live = this.live
    if (live?.asked.id !== run) return null
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const page = writable.getWriter()
    const { id, question, about = null, picture = null } = live.asked
    const before: AssistantEvent[] = [
      { asked: { id, question, about, picture } }, ...[...live.changes.values()].map(change => ({ change })), ...live.text ? [{ text: live.text }] : [], ...live.tool ? [{ tool: live.tool }] : [],
    ]
    for (const event of before) page.write(sent('event', event)).catch(() => undefined)
    if (live.end) {
      page.write(endOf(live.end)).catch(() => undefined)
      page.close().catch(() => undefined)
    } else {
      live.pages.add(page)
      page.closed.catch(() => live.pages.delete(page))
    }
    return readable
  }

  /** The run that is here, whether it still goes on or not. */
  get run() { return this.live?.asked.id ?? null }

  stop(run: string) {
    if (this.live?.asked.id === run) this.live.stopped.abort()
  }

  /** Looks after the run while it goes on: one that takes too long is stopped, and one that was lost is ended. */
  async alarm() {
    await this.endLost()
    if (!this.live || this.live.end) return
    if (Date.now() - this.live.began > limits.runMs) this.live.stopped.abort()
    await this.ctx.storage.setAlarm(Date.now() + limits.runWatchMs)
  }

  /** Ends a run the object no longer has in memory. What it changed stays in sight, with a turn that says no more. */
  private endLost() {
    return this.ending ??= this.endOne().finally(() => { this.ending = undefined })
  }
  private async endOne() {
    const before = this.live
    if (before && !before.end) return
    const kept = await this.ctx.storage.get<Kept>('run')
    if (!kept || kept.asked.id === before?.asked.id) return
    console.warn('TestReady assistant run was lost as its object was started again', { run: kept.asked.id })
    await new Conversations({ db: this.env.DB, organization: kept.organization, session: kept.session }).endLost(kept.conversation, kept.asked, kept.name, kept.model)
    // Unless another began meanwhile, which has its own.
    if (this.live === before) await this.forget()
  }

  /** Both at once, so that what a next run keeps comes after. */
  private forget() {
    return Promise.all([this.ctx.storage.deleteAlarm(), this.ctx.storage.deleteAll()])
  }
}
