import { defineStore } from 'pinia'
import { shallowReactive, watch } from 'vue'
import type { LearningBoardSummary, LearningOverview, LearningSessionList, LearningSessionSummary, LearnerMaterialSummary } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { learning, learningSessions } from './api'
import { upsert } from './upsert'

export const useLearningStore = defineStore('learning', () => {
  const session = useHostedSession()
  const overviews = shallowReactive(new Map<string, LearningOverview>())
  const chats = shallowReactive(new Map<string, LearningSessionList>())
  watch(() => session.grantsKey, () => {
    overviews.clear()
    chats.clear()
  }, { flush: 'sync' })

  async function loadOverview(id: string, signal: AbortSignal) {
    const { learning: overview } = await learning.overview(id, signal)
    if (!signal.aborted) overviews.set(id, overview)
  }

  function patch(id: string, update: (current: LearningOverview) => Partial<LearningOverview>) {
    const current = overviews.get(id)
    if (current) overviews.set(id, { ...current, ...update(current) })
  }

  async function loadChats(id: string, cursor: string | undefined, signal: AbortSignal) {
    const current = chats.get(id)
    const result = await learningSessions.list(id, cursor, signal)
    if (signal.aborted) return
    const latest = chats.get(id)?.sessions ?? []
    const known = new Set(latest.map(chat => chat.id))
    const removed = new Set(current?.sessions.filter(chat => !known.has(chat.id)).map(chat => chat.id))
    chats.set(id, { ...result, sessions: [...latest, ...result.sessions.filter(chat => !known.has(chat.id) && !removed.has(chat.id))] })
  }

  function updateChat(id: string, chatId: string, summary?: LearningSessionSummary) {
    const current = chats.get(id)
    const rest = current?.sessions.filter(chat => chat.id !== chatId) ?? []
    chats.set(id, { nextCursor: current?.nextCursor ?? null, sessions: summary ? [summary, ...rest] : rest })
  }

  return {
    overview: (id: string) => overviews.get(id),
    chatList: (id: string) => chats.get(id),
    loadOverview, loadChats, updateChat, patch,
    saveBoard: (id: string, board: LearningBoardSummary) => patch(id, overview => ({ boards: upsert(overview.boards, board, 0) })),
    saveMistakeBoard: (id: string, attemptId: string, board: LearningBoardSummary) => patch(id, overview => ({
      boards: upsert(overview.boards, board, 0),
      attempts: overview.attempts.map(attempt => attempt.id === attemptId ? { ...attempt, mistakeBoardId: board.id } : attempt),
    })),
    removeBoard: (id: string, boardId: string) => patch(id, overview => ({
      boards: overview.boards.filter(board => board.id !== boardId),
      attempts: overview.attempts.map(attempt => attempt.mistakeBoardId === boardId ? { ...attempt, mistakeBoardId: null } : attempt),
    })),
    saveMaterial: (id: string, material: LearnerMaterialSummary) => patch(id, overview => ({ materials: upsert(overview.materials, material, 0) })),
    removeMaterial: (id: string, materialId: string) => patch(id, overview => ({ materials: overview.materials.filter(material => material.id !== materialId) })),
  }
})
