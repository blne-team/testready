<script setup lang="ts">
import { Play } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/text/MarkdownText.vue'
import { Button } from '@/ui/components/button'

/** The card a lesson opens with: its lecture's title and learning objectives, and the button that starts it. */
defineProps<{ title: string; objectives: string }>()
const emit = defineEmits<{ start: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="grid max-h-full max-w-xl justify-items-center gap-4 overflow-y-auto rounded-xl bg-board p-6 text-center text-board-foreground shadow-lg">
    <h2 class="text-2xl font-semibold text-balance sm:text-4xl" v-bind="i18n.content">{{ title }}</h2>
    <section v-if="objectives.trim()" class="grid w-full gap-1 rounded-lg border border-board-line bg-board-panel px-4 py-3 text-start">
      <h3 class="text-xs font-medium text-board-muted">{{ i18n.t('lectureObjectives') }}</h3>
      <MarkdownText class="text-sm sm:text-base" :text="objectives" v-bind="i18n.content" />
    </section>
    <Button size="lg" class="min-h-11" @click="emit('start')"><Play aria-hidden="true" />{{ i18n.t('lessonStart') }}</Button>
  </div>
</template>
