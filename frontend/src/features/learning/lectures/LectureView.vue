<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { useLearning } from '../learningContext'
import { studyApi, type StudiedLecture } from '../studyApi'
import LectureStudy from './LectureStudy.vue'

/** Reads a lecture, and reads it again when another revision was published under the learner. */
const props = defineProps<{ lectureId: string }>()
const i18n = useI18nStore()
const { overview } = useLearning()
const studied = shallowRef<StudiedLecture>()
const { message, failure, run } = useRequestTask()
const load = () => run(async signal => {
  const read = await studyApi.lecture(overview.value.id, props.lectureId, signal)
  if (!signal.aborted) studied.value = read
}, 'learningLoadError')
onMounted(load)
</script>

<template>
  <LectureStudy v-if="studied && !message" :key="studied.lecture.revision" :lecture="studied.lecture" :position="studied.position" @changed="load" />
  <div v-else class="mx-auto grid w-full max-w-xl gap-4 p-4">
    <LoadingState v-if="!message" />
    <WorkspaceNotice v-else tone="error" :text="i18n.t(failure?.status === 404 ? 'learningUnavailable' : message)">
      <Button v-if="failure?.status === 404" variant="outline" size="sm" as-child><RouterLink :to="{ name: 'learning' }">{{ i18n.t('homeAllLectures') }}</RouterLink></Button>
      <Button v-else variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
  </div>
</template>
