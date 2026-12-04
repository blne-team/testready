<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowDown, Sparkles, X } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'

/**
 * The frame of a tutor conversation: a heading with actions, the scrolling transcript and the composer below it. It fills
 * whatever holds it (a side panel, a card or a sheet), so the conversation never covers the page it explains.
 */
const props = defineProps<{ id: string; title?: string; closable?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18nStore()
const transcript = ref<HTMLElement>()
const away = ref(false)

function updateScroll() {
  const log = transcript.value
  if (log) away.value = log.scrollHeight - log.scrollTop - log.clientHeight > 48
}

async function jumpToLatest() {
  await nextTick()
  const log = transcript.value
  if (log) log.scrollTop = log.scrollHeight
  updateScroll()
}

/** Scrolls the newest reply to the top of the transcript unless the learner has scrolled up to read earlier turns. */
async function revealReply() {
  const keepPosition = away.value
  await nextTick()
  const log = transcript.value
  if (!log) return
  if (!keepPosition) {
    const replies = log.querySelectorAll('[data-tutor-reply]')
    const latest = replies.item(replies.length - 1)
    if (latest) log.scrollTop += latest.getBoundingClientRect().top - log.getBoundingClientRect().top - 16
  }
  updateScroll()
}

defineExpose({ transcript, jumpToLatest, revealReply })
</script>

<template>
  <section :id="props.id" :aria-labelledby="`${props.id}-title`" class="flex h-full min-h-0 min-w-0 flex-col bg-background">
    <header class="flex min-h-12 shrink-0 items-center gap-1 border-b ps-4 pe-2">
      <Sparkles class="size-4 shrink-0 text-primary" aria-hidden="true" />
      <h2 :id="`${props.id}-title`" class="ms-1 min-w-0 flex-1 truncate text-sm font-semibold" dir="auto" tabindex="-1">
        {{ title ?? i18n.t('workspaceTutorTitle') }}
      </h2>
      <slot name="actions" />
      <Button v-if="closable" variant="ghost" size="icon-sm" :aria-label="i18n.t('workspaceTutorClose')" @click="emit('close')">
        <X aria-hidden="true" />
      </Button>
    </header>
    <div class="relative min-h-0 flex-1">
      <div ref="transcript" class="flex h-full flex-col gap-5 overflow-y-auto overscroll-contain p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        role="log" tabindex="0" :aria-label="i18n.t('workspaceTutorConversation')" @scroll.passive="updateScroll">
        <slot />
      </div>
      <Button v-if="away" variant="secondary" size="sm" class="absolute bottom-3 end-4 shadow-md" @click="jumpToLatest">
        <ArrowDown aria-hidden="true" />{{ i18n.t('workspaceTutorLatest') }}
      </Button>
    </div>
    <slot name="footer" />
  </section>
</template>
