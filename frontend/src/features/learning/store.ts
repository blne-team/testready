import { defineStore } from 'pinia'
import { shallowReactive, watch } from 'vue'
import type { LearningBoardSummary, LearningOverview, OwnMaterial } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { learning } from './api'
import { upsert } from './upsert'

export const useLearningStore = defineStore('learning', () => {
  const session = useHostedSession()
  const overviews = shallowReactive(new Map<string, LearningOverview>())
  watch(() => session.grantsKey, () => overviews.clear(), { flush: 'sync' })

  async function loadOverview(id: string, signal: AbortSignal) {
    const { learning: overview } = await learning.overview(id, signal)
    if (!signal.aborted) overviews.set(id, overview)
  }

  function patch(id: string, update: (current: LearningOverview) => Partial<LearningOverview>) {
    const current = overviews.get(id)
    if (current) overviews.set(id, { ...current, ...update(current) })
  }

  return {
    overview: (id: string) => overviews.get(id),
    loadOverview, patch,
    saveBoard: (id: string, board: LearningBoardSummary) => patch(id, overview => ({ boards: upsert(overview.boards, board, 0) })),
    removeBoard: (id: string, boardId: string) => patch(id, overview => ({ boards: overview.boards.filter(board => board.id !== boardId) })),
    saveMaterial: (id: string, material: OwnMaterial) => patch(id, overview => ({ materials: upsert(overview.materials, material, 0) })),
    removeMaterial: (id: string, materialId: string) => patch(id, overview => ({ materials: overview.materials.filter(material => material.id !== materialId) })),
  }
})
