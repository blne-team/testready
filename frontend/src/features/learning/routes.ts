import type { RouteLocationRaw } from 'vue-router'
import type { RecentLearningSession } from '@testready/shared'

/** `chat` names the open tutor chat on a lesson, course, notebook or board page. */
const withChat = (chat?: string) => chat ? { query: { chat } } : {}

export const lessonRoute = (id: string, chat?: string) => ({ name: 'learning-lesson', params: { id }, ...withChat(chat) })
export const spaceRoute = (spaceId: string, chat?: string) => ({ name: 'learning-space', params: { spaceId }, ...withChat(chat) })
export const notebookRoute = (personalSpaceId: string, chat?: string) =>
  ({ name: 'learning-personal-space', params: { personalSpaceId }, ...withChat(chat) })
export const boardRoute = (personalSpaceId: string, personalCanvasId: string, chat?: string) =>
  ({ name: 'learning-personal-canvas', params: { personalSpaceId, personalCanvasId }, ...withChat(chat) })

/** Where a chat lives: on its lesson or board, otherwise on its course or notebook page. */
export function chatRoute(chat: Pick<RecentLearningSession, 'id' | 'spaceId' | 'lessonId' | 'canvasId'>, kind: 'guided' | 'personal'): RouteLocationRaw {
  if (kind === 'guided') return chat.lessonId ? lessonRoute(chat.lessonId, chat.id) : spaceRoute(chat.spaceId, chat.id)
  return chat.canvasId ? boardRoute(chat.spaceId, chat.canvasId, chat.id) : notebookRoute(chat.spaceId, chat.id)
}
