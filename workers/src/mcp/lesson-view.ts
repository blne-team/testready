import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { z } from 'zod'
import {
  accountPages, lessonProblems, minuteMs, storyboard, storyboardLimits, uuidPattern, type DraftLessonPages, type LectureDraftRead, type LessonViewRead,
} from '@testready/shared'
import { platformRoute } from '../access/routes'
import type { App, Bindings } from '../platform/web/http'
import { idParam, notFound } from '../platform/web/request'
import { configEncryptionSecret, openSealed, sealSecret } from '../platform/crypto/secrets'
import { agentCalls, type AgentCalls, type AgentPlace, type AppFetch, type Refusal } from './app-call'

/**
 * How an agent, or the assistant, sees a lesson it wrote: a picture of part of a page's storyboard, which the site's own headless browser
 * (Browser Run, the optional `BROWSER` binding) takes of the app's lesson view page. That browser is signed in as nobody.
 * It carries a ticket, a sealed cookie only this Worker can write, that names the organization and session it looks in (an
 * agent's, or for the assistant the person's own), one page of one draft and a time soon past; the routes below read exactly
 * that for it, in that session, so a picture shows nothing the session may not read, and nothing once it ends.
 */
const ticketCookie = 'testready-lesson-view'
const ticketMs = 2 * minuteMs
const ticketOwner = (env: Bindings) => ({ kind: 'lesson_view', id: ticketCookie, audience: env.APP_ORIGIN } as const)
const ticket = z.strictObject({
  organization: z.string().regex(uuidPattern), session: z.string(), person: z.literal(true).optional(), lectureId: z.string().regex(uuidPattern), page: z.number().int().min(1), from: z.number().int().min(0), until: z.number(),
})
type Ticket = z.infer<typeof ticket>

const lecturePath = (lectureId: string) => `/authoring/lectures/${lectureId}`

/** Page `page` (from 1) of the draft lesson, with its header, as the agent reads it; null when it is out of reach or there is none. */
export async function draftPage({ json }: AgentCalls, lectureId: string, page: number) {
  const first = await json({ method: 'GET', path: lecturePath(lectureId) })
  if (first.status !== 200) return null
  const { lecture, lesson } = first.body as LectureDraftRead
  // Page positions count from 0, and a cursor names the one before the page it goes on to.
  const read = page === 1 ? lesson : (await json({ method: 'GET', path: `${lecturePath(lectureId)}/lesson?cursor=${page - 2}` })).body as DraftLessonPages
  return lecture.lesson && read.pages[0] ? { revision: read.revision, header: lecture.lesson, page: read.pages[0] } : null
}

const picture = { width: 1600, quality: 80, readyMs: 20_000 } as const

/**
 * A picture of page `page` of the draft lesson, at most `storyboardLimits.frames` frames of its storyboard from frame
 * `from`, with what each frame shows and what the checks find on the page.
 */
export async function viewLessonPage(env: Bindings, calls: AgentCalls, place: AgentPlace, { lectureId, page, from }: Pick<Ticket, 'lectureId' | 'page' | 'from'>) {
  const refused = (refusal: Refusal) => ({ refused: refusal })
  if (!env.BROWSER || !configEncryptionSecret(env)) return refused({ error: 'lesson_view_unavailable' })
  const draft = await draftPage(calls, lectureId, page)
  const frames = draft ? storyboard({ ...draft.header, pages: [draft.page] }) : []
  const shown = frames.slice(from, from + storyboardLimits.frames)
  if (!draft || !shown.length) return refused({ error: 'not_found' })
  const sealed = await sealSecret(env, ticketOwner(env), JSON.stringify({ ...place, lectureId, page, from, until: Date.now() + ticketMs } satisfies Ticket))
  const taken = await env.BROWSER.quickAction('screenshot', {
    url: `${env.APP_ORIGIN}/#${accountPages.lessonView}`,
    cookies: [{ name: ticketCookie, value: sealed, url: env.APP_ORIGIN, httpOnly: true, secure: env.APP_ORIGIN.startsWith('https:'), sameSite: 'Strict' }],
    viewport: { width: picture.width, height: picture.width },
    selector: '[data-lesson-view]',
    waitForSelector: { selector: '[data-lesson-view="ready"]', timeout: picture.readyMs },
    screenshotOptions: { type: 'jpeg', quality: picture.quality },
  })
  if (!taken.ok) {
    await taken.body?.cancel()
    return refused({ error: taken.status === 429 ? 'rate_limited' : 'lesson_view_failed' })
  }
  const next = from + shown.length
  return {
    image: { bytes: new Uint8Array(await taken.arrayBuffer()), type: 'image/jpeg' },
    body: {
      revision: draft.revision, page: draft.page.id, frames: shown.map(({ step, moment }, index) => ({ frame: from + index + 1, step, moment })),
      next: next < frames.length ? next : null, problems: lessonProblems({ pages: [draft.page] }),
    },
  }
}

/** The routes the lesson view page reads, open to whoever carries a ticket and to nobody else. */
export function lessonViewRoutes(app: AppFetch) {
  const routes = new Hono<App>()
  const route = platformRoute(routes)
  async function admitted(env: Bindings, sealed: string | undefined): Promise<Ticket | null> {
    const opened = sealed && configEncryptionSecret(env) ? await openSealed(env, ticketOwner(env), sealed) : null
    if (!opened) return null
    const read = ticket.parse(JSON.parse(opened))
    return read.until > Date.now() ? read : null
  }

  route('GET', '/lesson-view', 'public', async c => {
    const held = await admitted(c.env, getCookie(c, ticketCookie))
    if (!held) return notFound(c)
    const draft = await draftPage(agentCalls(app, c.env, c.executionCtx, held), held.lectureId, held.page)
    return draft ? c.json({ lesson: { ...draft.header, pages: [draft.page] }, from: held.from } satisfies LessonViewRead) : notFound(c)
  })

  route('GET', '/lesson-view/media/:media', 'public', async c => {
    const held = await admitted(c.env, getCookie(c, ticketCookie))
    if (!held) return notFound(c)
    return agentCalls(app, c.env, c.executionCtx, held).call({ method: 'GET', path: `${lecturePath(held.lectureId)}/media/${idParam(c, 'media')}` })
  })
  return routes
}
