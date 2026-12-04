<script setup lang="ts">
import MarkdownText from './MarkdownText.vue'
import { useI18nStore } from '@/i18n/store'

defineProps<{ objectives: string; body: string }>()
const i18n = useI18nStore()
</script>

<template>
  <div v-if="objectives" class="my-5 rounded-e-lg border-s-4 border-primary bg-muted px-4 py-3">
    <h2 class="mb-1 font-semibold">{{ i18n.t('lessonObjectives') }}</h2>
    <MarkdownText :text="objectives" />
  </div>
  <MarkdownText v-if="body" class="text-base leading-7 wrap-anywhere" :text="body" />
</template>
