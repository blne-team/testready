<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import LearningCheckpointResults from './LearningCheckpointResults.vue'

const i18n = useI18nStore()
</script>

<template>
  <div class="grid max-w-3xl gap-6">
    <h1 class="text-3xl font-semibold tracking-tight">{{ i18n.t('learningCheckpointResults') }}</h1>
    <LearningCheckpointResults />
  </div>
</template>
