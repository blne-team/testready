<script setup lang="ts">
import { reactive, ref, useTemplateRef } from 'vue'
import { useIntersectionObserver } from '@vueuse/core'
import { slideNarration, type LectureDeck } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import BoardPlayerActions from '../canvas/BoardPlayerActions.vue'
import type { useSlideDecks } from '../canvas/slide-decks'
import LectureSlidePage from './LectureSlidePage.vue'
import type { SlideMedia } from './slideContext'

defineProps<{
  deck: LectureDeck; media: SlideMedia; acquire: ReturnType<typeof useSlideDecks>
  noteCount: (id: string) => number; canAnnotate: boolean; showAsk: boolean; canAsk: boolean
}>()
const emit = defineEmits<{ note: [id: string]; reveal: [id: string]; ask: [id: string]; playMedia: [] }>()
const i18n = useI18nStore()

/** Slides render as they come within a screen of the view, so their documents, images and diagrams load as the learner reads. */
const lookahead = '100% 0px'
const scroller = ref<HTMLElement>()
const pages = useTemplateRef<HTMLElement[]>('pages')
const rendered = reactive(new Set<string>())
useIntersectionObserver(pages, entries => {
  for (const entry of entries) {
    const id = entry.target instanceof HTMLElement ? entry.target.dataset.slide : undefined
    if (entry.isIntersecting && id) rendered.add(id)
  }
}, { root: scroller, rootMargin: lookahead })
</script>

<template>
  <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto bg-muted">
    <ol class="mx-auto grid max-w-5xl gap-5 p-2 sm:p-5">
      <li v-for="(slide, index) in deck.slides" ref="pages" :key="slide.id" :data-slide="slide.id" class="min-w-0 overflow-hidden rounded-lg border bg-background">
        <div v-if="!rendered.has(slide.id)" class="aspect-video" />
        <LectureSlidePage v-else :slide="slide" :number="index + 1" :total="deck.slides.length" :media="media" :acquire="acquire" reader @play-media="emit('playMedia')">
          <template #quiz><slot name="quiz" :id="slide.id" /></template>
        </LectureSlidePage>
        <div class="grid gap-1 border-t px-4 py-3 sm:px-6">
          <p class="max-w-prose text-sm leading-relaxed text-foreground sm:text-base" v-bind="i18n.content">{{ slideNarration(slide) }}</p>
          <div class="flex justify-end">
            <BoardPlayerActions :notes="noteCount(slide.id)" :can-annotate="canAnnotate" :show-ask="showAsk" :can-ask="canAsk"
              @note="emit('note', slide.id)" @reveal="emit('reveal', slide.id)" @ask="emit('ask', slide.id)" />
          </div>
        </div>
      </li>
    </ol>
  </div>
</template>
