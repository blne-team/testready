<script setup lang="ts">
import MarkdownText from '@/components/common/MarkdownText.vue'
import { useI18nStore } from '@/stores/i18n'

defineProps<{ objectives: string; body: string }>()
const i18n = useI18nStore()
</script>

<template>
  <div v-if="objectives" class="lesson-objectives">
    <h2>{{ i18n.t('lessonObjectives') }}</h2>
    <MarkdownText :text="objectives" />
  </div>
  <MarkdownText v-if="body" class="lesson-body" :text="body" />
</template>

<style scoped>
.lesson-objectives {
  margin-block: 1.4rem 1.8rem;
  padding: .9rem 1.2rem;
  border-inline-start: 3px solid rgb(var(--md-primary));
  border-radius: 0 .5rem .5rem 0;
  background: rgb(var(--md-surface-container-low));
}
.lesson-objectives h2 { margin-block-end: .4rem; font-weight: 650; }
.lesson-body { font-size: 1.06rem; line-height: 1.75; overflow-wrap: anywhere; }
</style>
