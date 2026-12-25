import { fileUse } from '../learning/stored-file-uses'
import { agentCalls, type AppFetch } from '../mcp/app-call'
import type { ToolContext } from '../mcp/tool'
import type { RequestContext } from '../platform/http'
import { sessionToken } from '../platform/identity'
import { ConversationPictures } from '../tutor/conversation-pictures'
import { Conversations } from './conversations'

/** What a tool acts with: the person's own session, in the organization of the address. `pages` is where its pages are. */
export function toolContext(app: AppFetch, c: RequestContext, pages = ''): ToolContext {
  const place = { organization: c.get('scope').organization, session: sessionToken(c), person: true } as const
  return { env: c.env, calls: agentCalls(app, c.env, c.executionCtx, place), place, pages }
}
export const conversations = (c: RequestContext) => new Conversations(c.get('scope'))
export const pictures = (c: RequestContext) => new ConversationPictures(c, fileUse)
