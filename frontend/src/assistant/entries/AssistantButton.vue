<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { Sparkles } from '@lucide/vue'
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import { useAssistant } from '../useAssistant'
import { jobWords } from '../words'

/** Opens the assistant, from the same corner on every page: above the bar on phones, and above a lesson's controls. */
const i18n = useI18nStore()
const route = useRoute()
const assistant = useAssistant()
const button = useTemplateRef('button')
// Closed, the panel gives the focus back to what opened it.
watch(() => assistant.shown, async shown => {
  await nextTick()
  if (!shown && (document.activeElement === document.body || !document.activeElement)) button.value?.focus({ preventScroll: true })
})
useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key.toLowerCase() !== 'j' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || !assistant.available) return
  event.preventDefault()
  assistant.open = !assistant.open
})
</script>

<template>
  <button v-if="assistant.available && !assistant.shown" ref="button" type="button" aria-haspopup="dialog" aria-keyshortcuts="Control+J Meta+J" :aria-label="i18n.t(jobWords[assistant.job].ask)"
    class="fixed end-4 z-30 flex h-13 min-w-13 items-center justify-center gap-2 rounded-full bg-primary font-medium text-primary-foreground shadow-lg transition-transform duration-150 ease-out-strong hover:scale-[1.03] focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none active:scale-95 md:end-6 md:px-5"
    :class="route.name === 'lecture' || route.name === 'teach-lecture' ? 'bottom-24' : route.meta.layout === 'study' ? 'bottom-5 md:bottom-6' : 'bottom-[calc(var(--phone-navigation-height)+1.25rem+env(safe-area-inset-bottom))] md:bottom-6'" @click="assistant.open = true">
    <Sparkles class="size-5" aria-hidden="true" /><span class="max-md:hidden">{{ i18n.t(jobWords[assistant.job].ask) }}</span>
  </button>
</template>
