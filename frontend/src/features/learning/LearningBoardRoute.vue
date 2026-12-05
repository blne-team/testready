<script setup lang="ts">
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import BoardPage from './BoardPage.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import { learning } from './api'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { useLearningResource } from './useLearningResource'

const route = useRoute()
const i18n = useI18nStore()
const overview = useLearningOverview()
const { canUseBoards } = useLearningAccess()
const boardId = route.params.boardId as string
const { data, failure, message, load } = useLearningResource(signal =>
  canUseBoards.value ? learning.board(overview.value.id, boardId, signal) : Promise.resolve(undefined))
</script>

<template>
  <WorkspaceNotice v-if="!canUseBoards" :text="i18n.t('learningDenied')" />
  <LearningLoadNotice v-else-if="!data" :unavailable="failure?.status === 404" :message="message" @retry="load" />
  <BoardPage v-else :details="data.details" :initial-canvas="data.canvas" />
</template>
