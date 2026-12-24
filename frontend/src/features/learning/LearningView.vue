<script setup lang="ts">
import { onMounted, shallowRef, type Ref } from 'vue'
import type { LearningOverview } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import ReadState from '@/app/ReadState.vue'
import PageFrame from '@/ui/PageFrame.vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { provideLearning } from './learningContext'
import { studyApi } from './studyApi'

/** A learning and its pages: read once, and shown to each of them (`useLearning`). */
const props = defineProps<{ learningId: string }>()
const i18n = useI18nStore()
const overview = shallowRef<LearningOverview>()
const { message, failure, run } = useRequestTask()
const load = () => run(async signal => {
  const { learning } = await studyApi.overview(props.learningId, signal)
  if (!signal.aborted) overview.value = learning
}, 'learningLoadError')
onMounted(load)
// The pages render only once it is read.
provideLearning({
  overview: overview as Ref<LearningOverview>,
  reload: load,
  studied(id, progress) {
    const learning = overview.value!
    overview.value = { ...learning, lectures: learning.lectures.map(lecture => lecture.id === id ? { ...lecture, ...progress } : lecture) }
  },
})
</script>

<template>
  <RouterView v-if="overview" v-slot="{ Component, route }"><component :is="Component" :key="route.fullPath" /></RouterView>
  <PageFrame v-else width="narrow" class="p-4">
    <ReadState :value="undefined" :message="failure?.status === 404 ? 'learningUnavailable' : message" @retry="load">
      <template v-if="failure?.status === 404" #instead><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'explore' }">{{ i18n.t('navExplore') }}</RouterLink></Button></template>
    </ReadState>
  </PageFrame>
</template>
