<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import { useRequestTask } from '@/app/requests/useRequestTask'
import ReadState from '@/app/requests/ReadState.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { useLearning } from '../overview/learningContext'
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
  <PageFrame v-else width="narrow" class="p-4">
    <ReadState :value="undefined" :message="failure?.status === 404 ? 'learningUnavailable' : message" @retry="load">
      <template v-if="failure?.status === 404" #instead><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'learning' }">{{ i18n.t('homeAllLectures') }}</RouterLink></Button></template>
    </ReadState>
  </PageFrame>
</template>
