<script setup lang="ts">
import { useRoute } from 'vue-router'
import LecturePage from './LecturePage.vue'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import { learning } from '../api'
import { useLearningOverview } from '../learningContext'
import { useLearningResource } from '../useLearningResource'
import { useLearningStore } from '../store'

const route = useRoute()
const overview = useLearningOverview()
const learningId = overview.value.id
const lectureId = route.params.lectureId as string
const store = useLearningStore()
/** Set when the lecture changed under the learner: the overview's progress is read again with it. */
let stale = false
const { data, failure, message, load } = useLearningResource(async signal => {
  const [page] = await Promise.all([learning.lecture(learningId, lectureId, signal), stale && store.loadOverview(learningId, signal)])
  stale = false
  return page
})

function reload() {
  stale = true
  return load()
}
</script>

<template>
  <LearningLoadNotice v-if="!data || failure?.status === 404 || failure?.status === 403" :unavailable="failure?.status === 404" :message="message" @retry="load" />
  <LecturePage v-else :key="data.lecture.revision" :lecture="data.lecture" :initial-board="data.board" :position="data.position" @changed="reload" />
</template>
