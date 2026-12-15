<script setup lang="ts">
import LearningHome from './LearningHome.vue'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import { learning } from '../api'
import { useLearningResource } from '../useLearningResource'

const { data, message, load } = useLearningResource(learning.home)
</script>

<template>
  <div class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-9">
    <LearningHome v-if="data" :home="data" />
    <LearningLoadNotice v-else :message="message" @retry="load" />
  </div>
</template>
