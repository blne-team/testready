<script setup lang="ts">
import { computed, ref } from 'vue'
import { refDebounced, useEventListener, useTextSelection } from '@vueuse/core'
import { Sparkles } from '@lucide/vue'
import { assistantLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useAssistant } from '../useAssistant'

/** Offers to ask about words someone selects on the page: a line of a board, a passage, a question. */
const i18n = useI18nStore()
const assistant = useAssistant()
const { text, rects, selection } = useTextSelection()
/** Only words of the page itself count, not those of the conversation or what someone types. */
const words = computed(() => {
  const node = selection.value?.anchorNode
  const element = node instanceof Element ? node : node?.parentElement
  return element?.closest('main') && !element.closest('input, textarea, [contenteditable]') ? text.value.replace(/\s+/g, ' ').trim().slice(0, assistantLimits.aboutChars) : ''
})
const settled = refDebounced(words, 250)
const moved = ref(false)
useEventListener('scroll', () => { moved.value = true }, { capture: true, passive: true })
useEventListener(document, 'selectionchange', () => { moved.value = false })
const at = computed(() => {
  const last = rects.value.at(-1)
  return last && { top: `${Math.min(last.bottom + 8, window.innerHeight - 60)}px`, left: `${Math.min(Math.max(last.left, 8), window.innerWidth - 190)}px` }
})
function ask() {
  assistant.point(words.value)
  selection.value?.removeAllRanges()
}
</script>

<template>
  <button v-if="assistant.available && settled && settled === words && at && !moved" type="button" class="fixed z-30 flex h-11 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-medium text-background shadow-lg focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:outline-none" :style="at" @pointerdown.prevent @click="ask">
    <Sparkles class="size-4" aria-hidden="true" />{{ i18n.t('assistantAskThis') }}
  </button>
</template>
