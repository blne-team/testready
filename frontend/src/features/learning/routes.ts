import type { LearningSessionSummary } from '@testready/shared'

export const overviewRoute = (learningId: string) => ({ name: 'learning-overview', params: { learningId } })
export const recordsRoute = (learningId: string) => ({ name: 'learning-records', params: { learningId } })
export const chatPageRoute = (learningId: string, chatId?: string) => ({ name: 'learning-chat', params: { learningId, chatId } })
export const lectureRoute = (learningId: string, lectureId: string, chatId?: string) =>
  ({ name: chatId ? 'lecture-chat' : 'learning-lecture', params: { learningId, lectureId, ...(chatId && { chatId }) } })
export const boardRoute = (learningId: string, boardId: string, chatId?: string) =>
  ({ name: chatId ? 'board-chat' : 'learning-board', params: { learningId, boardId, ...(chatId && { chatId }) } })
export const materialRoute = (learningId: string, key: string) => ({ name: 'learning-material', params: { learningId, key } })
export const ownMaterialRoute = (learningId: string, id: string) => ({ name: 'learning-own-material', params: { learningId, id } })

export const managerCollectionRoute = (id: string) => ({ name: 'manager-collection', params: { id, tab: 'learnings' } })
export const editorRoute = (learningId: string, staff = false) =>
  ({ name: staff ? 'manager-learning-edit' : 'learning-edit', params: { learningId } })
export const lectureEditorRoute = (learningId: string, lectureId: string, staff = false) =>
  ({ name: staff ? 'manager-lecture-edit' : 'learning-lecture-edit', params: { learningId, lectureId } })

export function chatRoute(chat: LearningSessionSummary) {
  if (chat.lectureId) return lectureRoute(chat.learningId, chat.lectureId, chat.id)
  if (chat.boardId) return boardRoute(chat.learningId, chat.boardId, chat.id)
  return chatPageRoute(chat.learningId, chat.id)
}
