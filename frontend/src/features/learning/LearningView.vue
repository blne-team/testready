<script setup lang="ts">
import { onMounted, shallowRef, type Ref } from 'vue'
import type { LearningOverview } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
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
  studied(id, progress) {
    const learning = overview.value!
    overview.value = { ...learning, lectures: learning.lectures.map(lecture => lecture.id === id ? { ...lecture, ...progress } : lecture) }
  },
})
</script>

<template>
  <RouterView v-if="overview" v-slot="{ Component, route }"><component :is="Component" :key="route.fullPath" /></RouterView>
  <div v-else class="mx-auto grid w-full max-w-xl gap-4 p-4">
    <LoadingState v-if="!message" />
    <WorkspaceNotice v-else tone="error" :text="i18n.t(failure?.status === 404 ? 'learningUnavailable' : message)">
      <Button v-if="failure?.status === 404" variant="outline" size="sm" as-child><RouterLink :to="{ name: 'learnings' }">{{ i18n.t('learningPlural') }}</RouterLink></Button>
      <Button v-else variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
  </div>
</template>
