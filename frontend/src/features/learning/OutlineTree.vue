<script setup lang="ts">
import type { AuthoredLecture, AuthoredModule } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { inSyllabusOrder } from './outline'

defineProps<{ modules: AuthoredModule[]; lectures: AuthoredLecture[] }>()
defineSlots<{
  module: (props: { module: AuthoredModule }) => unknown
  lecture: (props: { lecture: AuthoredLecture }) => unknown
}>()
const i18n = useI18nStore()
</script>

<template>
  <p v-if="!modules.length" class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
  <ol v-else class="divide-y rounded-lg border">
    <li v-for="module in inSyllabusOrder(modules)" :key="module.id" class="min-w-0 p-4">
      <slot name="module" :module="module" />
      <ol class="mt-2 grid gap-1 border-s ps-3">
        <li v-for="lecture in inSyllabusOrder(lectures.filter(item => item.moduleId === module.id))" :key="lecture.id">
          <slot name="lecture" :lecture="lecture" />
        </li>
      </ol>
    </li>
  </ol>
</template>
