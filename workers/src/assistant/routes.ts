import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { assistantLimits as limits, assistantNeeds, requestBodyLimits } from '@testready/shared'
import { heldSomewhere, takingExam } from '../access/access'
import { organizationRoute } from '../access/routes'
import type { AppFetch } from '../mcp/app-call'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/web/http'
import { idParam, keysetCursor, notFound, numberParam } from '../platform/web/request'
import { storedFiles, wholeUpload } from '../platform/storage/stored-objects'
import { conversations, pictures, toolContext } from './conversations/acting'
import { AssistantChanges } from './conversations/changes'
import { conversationRun } from './answers/conversation-run'
import { writeDown } from './conversations/speech'
import { runShared } from './answers/tools'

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
  route('GET', '/assistant/conversations', 'member', 'organization', async c => c.json(await conversations(c).page(keysetCursor(c.req.query('cursor')))))
  route('GET', '/assistant/conversations/:id', 'member', 'organization', async c => {
    const before = c.req.query('before')
    const page = await conversations(c).read(idParam(c, 'id'), before === undefined ? Number.MAX_SAFE_INTEGER : numberParam(before, 1))
    return page ? c.json(page) : notFound(c)
  })
  /** What the member is being answered somewhere, for a page that was opened anew; null when nothing is. */
  route('GET', '/assistant/running', 'member', 'organization', async c => c.json(await conversations(c).running()))
  route('DELETE', '/assistant/conversations/:id', 'member', 'organization', async c => {
    const removed = await conversations(c).remove(idParam(c, 'id'))
    if (!removed) return notFound(c)
    // The run that still answered in it has nothing left to do.
    if (removed.run) await conversationRun(c.env, c.get('scope').organization, idParam(c, 'id')).fetch(new Request(`${c.req.url}/runs/${removed.run}/stop`, { method: 'POST', headers: c.req.raw.headers }))
    await storedFiles(c).discard(removed.pictures)
    return c.body(null, 204)
  })
  route('PUT', '/assistant/pictures/:id', 'member', 'organization', wholeUpload, async c => await unheard(c) ?? pictures(c).upload(idParam(c, 'id')))
  route('GET', '/assistant/pictures/:id', 'member', 'organization', c => pictures(c).serve(idParam(c, 'id')))
  route('POST', '/assistant/speech', 'member', 'organization', requestBodyLimit(limits.spokenBytes), async c => await unheard(c) ?? writeDown(c))

  /** The person carries out what the assistant proposed. It is their own act, as if they had done it on its page. */
  route('POST', '/assistant/changes/:id/press', 'member', 'organization', async c => {
    const [id, changes] = [idParam(c, 'id'), new AssistantChanges(c.get('scope'))]
    const waiting = await changes.waiting(id)
    // Taken before it is carried out, so that two presses do it once.
    const taken = waiting && await changes.move(id, 'waiting', 'done')
    if (!taken) return fail(c, 'management_conflict', 409)
    const { status, body } = await runShared(toolContext(app, c), waiting.tool, waiting.input)
    if (status < 400) return c.json(taken)
    await changes.move(id, 'done', 'waiting')
    return c.json(body as object, status as ContentfulStatusCode)
  })
  route('POST', '/assistant/changes/:id/decline', 'member', 'organization', async c => {
    const declined = await new AssistantChanges(c.get('scope')).move(idParam(c, 'id'), 'waiting', 'declined')
    return declined ? c.json(declined) : fail(c, 'management_conflict', 409)
  })
  route('POST', '/assistant/changes/:id/undo', 'member', 'organization', async c => {
    const undone = await new AssistantChanges(c.get('scope')).undo(idParam(c, 'id'), toolContext(app, c).calls)
    return undone && undone !== 'moved' ? c.json(undone) : fail(c, 'management_conflict', 409)
  })

  // A conversation's own object answers these (`answeringRoutes`), so that an answer outlives the page that asked for it.
  const handedOn = async (c: RequestContext) => {
    const answered = await conversationRun(c.env, c.get('scope').organization, idParam(c, 'id')).fetch(c.req.raw)
    // What another Worker answers cannot be given headers, as the application gives every response.
    return new Response(answered.body, answered)
  }
  route('POST', '/assistant/conversations/:id/turns', 'member', 'organization', requestBodyLimit(requestBodyLimits.tools), handedOn)
  route('GET', '/assistant/conversations/:id/run', 'member', 'organization', handedOn)
  route('POST', '/assistant/conversations/:id/runs/:run/stop', 'member', 'organization', handedOn)
  return routes
}
