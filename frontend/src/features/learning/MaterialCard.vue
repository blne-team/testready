<script setup lang="ts">
import { ExternalLink, X } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'

/** A material opened on the board, read beside the lecture and the learner's notes. */
defineProps<{ title: string; details?: string; sections: { locator: string; text: string }[]; sourceUrl?: string; lang?: string }>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <article class="flex max-h-(--board-card-height) w-[min(28rem,var(--board-card-width))] flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
    <header class="flex items-start gap-2 border-b px-4 py-3" :lang="lang" dir="auto">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold wrap-anywhere">{{ title }}</h2>
        <p v-if="details" class="text-xs text-muted-foreground">{{ details }}</p>
      </div>
      <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasCloseMaterial', { title })" @click="emit('close')"><X aria-hidden="true" /></Button>
    </header>
    <div class="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 py-3 text-sm leading-relaxed select-text" data-board-scroll :lang="lang" dir="auto">
      <section v-for="(section, index) in sections" :key="index" class="mb-4 last:mb-0">
        <h3 v-if="section.locator" class="mb-1 text-xs font-medium text-muted-foreground">{{ section.locator }}</h3>
        <p class="whitespace-pre-wrap wrap-anywhere">{{ section.text }}</p>
      </section>
      <a v-if="sourceUrl" :href="sourceUrl" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1 text-primary underline underline-offset-2">
        {{ i18n.t('lectureOriginalSource') }}<ExternalLink class="size-3.5" aria-hidden="true" />
      </a>
    </div>
  </article>
</template>
