<script setup lang="ts">
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import BoardPage from './BoardPage.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import { learning } from './api'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { useLearningResource } from './useLearningResource'
import { useLearningStore } from './store'

const route = useRoute()
const i18n = useI18nStore()
const overview = useLearningOverview()
const store = useLearningStore()
const { canUseBoards } = useLearningAccess()
const boardId = route.params.boardId as string
const { data, failure, message, load } = useLearningResource(async signal => {
  if (!canUseBoards.value) return
  const learningId = overview.value.id
  const result = await learning.board(learningId, boardId, signal)
  // A board opened by URL can have been created in another tab after this overview loaded.
  if (!signal.aborted && !overview.value.boards.some(board => board.id === result.details.id)) {
    await store.loadOverview(learningId, signal)
  }
  return result
})
</script>

<template>
  <WorkspaceNotice v-if="!canUseBoards" :text="i18n.t('learningDenied')" />
  <LearningLoadNotice v-else-if="!data" :unavailable="failure?.status === 404" :message="message" @retry="load" />
  <BoardPage v-else :details="data.details" :initial-canvas="data.canvas" />
</template>
