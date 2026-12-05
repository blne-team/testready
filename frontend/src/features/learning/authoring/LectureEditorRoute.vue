<script setup lang="ts">
import { useRoute } from 'vue-router'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import { useLearningResource } from '../useLearningResource'
import LectureEditor from './LectureEditor.vue'
import { authoring } from './api'
import { updateSyllabusLecture } from './syllabus'
import { useAuthoringWorkspace } from './context'

const route = useRoute()
const workspace = useAuthoringWorkspace()
const id = route.params.lectureId as string
const listed = workspace.value.lectures.some(lecture => lecture.id === id)
const { data, message, failure, load } = useLearningResource(async signal => {
  if (!listed) return
  const { lecture } = await authoring.lecture(id, signal)
  if (!signal.aborted) workspace.value = updateSyllabusLecture(workspace.value, lecture)
  return lecture
})
</script>

<template>
  <LectureEditor v-if="data" :lecture="data" />
  <LearningLoadNotice v-else :unavailable="!listed || failure?.status === 404" :message="message" @retry="load" />
</template>
