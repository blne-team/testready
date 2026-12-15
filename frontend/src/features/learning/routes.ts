import type { DocumentRef, TutorConversationSummary } from '@testready/shared'

/** A learning's overview, with one of its conversations about the whole learning open in the overview's tutor. */
export const overviewRoute = (learningId: string, chatId?: string) =>
  ({ name: chatId ? 'overview-chat' : 'learning-overview', params: { learningId, ...(chatId && { chatId }) } })
export const recordsRoute = (learningId: string) => ({ name: 'learning-records', params: { learningId } })
export const lectureRoute = (learningId: string, lectureId: string, chatId?: string) =>
  ({ name: chatId ? 'lecture-chat' : 'learning-lecture', params: { learningId, lectureId, ...(chatId && { chatId }) } })
export const boardRoute = (learningId: string, boardId: string, chatId?: string) =>
  ({ name: chatId ? 'board-chat' : 'learning-board', params: { learningId, boardId, ...(chatId && { chatId }) } })
/** A material of the learning at a revision in the reader, at one of its sections: a cited one, or the learner's own (revision 0). */
export const materialRoute = (learningId: string, { materialId, revision }: DocumentRef, sectionId?: string) =>
  ({ name: 'learning-material', params: { learningId, materialId, revision: String(revision), ...(sectionId && { sectionId }) } })

export const managerCollectionRoute = (id: string) => ({ name: 'manager-collection', params: { id, tab: 'learnings' } })
export const editorRoute = (learningId: string, staff = false) =>
  ({ name: staff ? 'manager-learning-edit' : 'learning-edit', params: { learningId } })
export const lectureEditorRoute = (learningId: string, lectureId: string, staff = false) =>
  ({ name: staff ? 'manager-lecture-edit' : 'learning-lecture-edit', params: { learningId, lectureId } })

/** Where a learning conversation opens: on its lecture or board, or on its learning's overview. */
export function conversationRoute({ id, place }: TutorConversationSummary) {
  if (place.kind !== 'learning') throw new Error('Not a learning conversation')
  if (place.lectureId) return lectureRoute(place.learningId, place.lectureId, id)
  if (place.boardId) return boardRoute(place.learningId, place.boardId, id)
  return overviewRoute(place.learningId, id)
}
