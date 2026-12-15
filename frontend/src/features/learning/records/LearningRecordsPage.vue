<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import LearningCheckpointResults from './LearningCheckpointResults.vue'
import LearningMistakes from './LearningMistakes.vue'

const i18n = useI18nStore()
</script>

<template>
  <div class="grid max-w-3xl gap-8">
    <h1 class="text-3xl font-semibold tracking-tight">{{ i18n.t('learningRecords') }}</h1>
    <LearningMistakes />
    <LearningCheckpointResults />
  </div>
</template>
