<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import LecturePage from './LecturePage.vue'
import LearningLoadNotice from './LearningLoadNotice.vue'
import { learning } from './api'
import { useLearningOverview } from './learningContext'
import { useLearningResource } from './useLearningResource'
import { useLearningStore } from './store'

const route = useRoute()
const store = useLearningStore()
const overview = useLearningOverview()
const learningId = overview.value.id
const lectureId = route.params.lectureId as string
const { data, failure, message, load } = useLearningResource(signal => learning.lecture(learningId, lectureId, signal))
// The overview holds progress the learner changes on other pages; a lecture newer than the overview keeps its own.
const lecture = computed(() => data.value &&
  { ...data.value.lecture, completed: overview.value.lectures.find(item => item.id === lectureId)?.completed ?? data.value.lecture.completed })

async function refresh() {
  await load()
  if (!message.value && data.value) {
    const { completed, quizzes } = data.value.lecture
    store.patch(learningId, current => ({ lectures: current.lectures.map(item => item.id === lectureId ?
      { ...item, completed, quizzes: quizzes.length, quizzesCorrect: quizzes.filter(quiz => quiz.result?.correct).length } : item) }))
  }
}
</script>

<template>
  <LearningLoadNotice v-if="!data || !lecture || failure?.status === 404 || failure?.status === 403" :unavailable="failure?.status === 404" :message="message" @retry="load" />
  <LecturePage v-else :lecture="lecture" :initial-canvas="data.canvas" @changed="refresh" />
</template>
