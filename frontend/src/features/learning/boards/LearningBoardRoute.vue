<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import BoardPage from './BoardPage.vue'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import { learning } from '../api'
import { useLearningOverview } from '../learningContext'
import { useLearningResource } from '../useLearningResource'
import { lectureRoute } from '../routes'
import { useLearningStore } from '../store'

const route = useRoute()
const router = useRouter()
const overview = useLearningOverview()
const store = useLearningStore()
const boardId = route.params.boardId as string
const { data, failure, message, load } = useLearningResource(async signal => {
  const learningId = overview.value.id
  const result = await learning.board(learningId, boardId, signal)
  // A lecture's board is opened with its lecture.
  if (result.details.lectureId) {
    await router.replace(lectureRoute(learningId, result.details.lectureId))
    return
  }
  // A board opened by URL can have been created in another tab after this overview loaded.
  if (!signal.aborted && !overview.value.boards.some(board => board.id === result.details.id)) {
    await store.loadOverview(learningId, signal)
  }
  return result
})
</script>

<template>
  <LearningLoadNotice v-if="!data" :unavailable="failure?.status === 404" :message="message" @retry="load" />
  <BoardPage v-else :details="data.details" :initial-content="data.content" />
</template>
