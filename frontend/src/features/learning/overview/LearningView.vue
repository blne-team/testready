<script setup lang="ts">
import { computed, type Ref } from 'vue'
import type { LearningOverview } from '@testready/shared'
import { useKept, useRead } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { provideLearning } from './learningContext'
import { studyApi } from '../studyApi'

/** A learning and its pages: read once, and shown to each of them (`useLearning`). */
const props = defineProps<{ learningId: string }>()
const i18n = useI18nStore()
const kept = useKept()
const read = () => studyApi.overview(props.learningId)
const { value, message, failure, retry } = useRead(read, 'learningLoadError')
const overview = computed(() => value.value?.learning)
// The pages render only once it is read.
provideLearning({
  overview: overview as Ref<LearningOverview>,
  studied: (id, progress) => kept.anticipate(read(), ({ learning }) => ({ learning: { ...learning, lectures: learning.lectures.map(lecture => lecture.id === id ? { ...lecture, ...progress } : lecture) } })),
})
</script>

<template>
  <RouterView v-if="overview" v-slot="{ Component, route }"><component :is="Component" :key="route.fullPath" /></RouterView>
  <PageFrame v-else width="narrow" class="p-4">
    <ReadState :value="undefined" :message="failure?.status === 404 ? 'learningUnavailable' : message" @retry="retry">
      <template v-if="failure?.status === 404" #instead><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'explore' }">{{ i18n.t('navExplore') }}</RouterLink></Button></template>
    </ReadState>
  </PageFrame>
</template>
