<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowDown, Sparkles, X } from '@lucide/vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'
import { transcriptScroll, type TranscriptCamera } from './layout'

/**
 * The frame of a tutor conversation: a heading (the `title` slot, such as a menu of earlier conversations) with actions
 * and a close button, the scrolling transcript and the composer below it. It fills whatever holds it (a side panel or a
 * sheet), so the conversation never covers the page it explains.
 */
const props = defineProps<{ id: string; camera?: TranscriptCamera; canvas?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18nStore()
const transcript = ref<HTMLElement>()
const away = ref(false)

function updateScroll() {
  const log = transcript.value
  if (log && !props.camera) away.value = log.scrollHeight - log.scrollTop - log.clientHeight > transcriptScroll.awayPx
}

async function jumpToLatest() {
  await nextTick()
  const log = transcript.value
  if (props.camera) return props.camera.latest(true)
  if (log) log.scrollTop = log.scrollHeight
  updateScroll()
}

/** Scrolls the newest reply to the top of the transcript unless the learner has scrolled up to read earlier turns. */
async function revealReply() {
  const keepPosition = away.value
  await nextTick()
  const log = transcript.value
  if (props.camera) return props.camera.latest(false)
  if (!log) return
  if (!keepPosition) {
    const replies = log.querySelectorAll(props.canvas ? '[data-turn]' : '[data-tutor-reply]')
    const latest = replies.item(replies.length - 1)
    if (latest) log.scrollTop += latest.getBoundingClientRect().top - log.getBoundingClientRect().top - transcriptScroll.replyMarginPx
  }
  updateScroll()
}

function prepend(height: number) {
  if (props.camera) props.camera.prepend(height)
  else if (transcript.value) transcript.value.scrollTop += height
}

defineExpose({ transcript, jumpToLatest, revealReply, prepend })
</script>

<template>
  <section :id="props.id" :aria-labelledby="`${props.id}-title`" class="flex min-h-0 min-w-0 flex-col" :class="[!camera && 'h-full', canvas ? 'bg-transparent' : 'bg-background']">
    <header class="flex min-h-12 shrink-0 items-center gap-1 border-b ps-4 pe-2" :class="{ 'bg-background': canvas }">
      <Sparkles class="size-4 shrink-0 text-primary" aria-hidden="true" />
      <h2 :id="`${props.id}-title`" class="ms-1 min-w-0 flex-1 truncate text-sm font-semibold" dir="auto" tabindex="-1">
        <slot name="title" />
      </h2>
      <slot name="actions" />
      <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('workspaceTutorClose')" @click="emit('close')">
        <X aria-hidden="true" />
      </Button>
    </header>
    <div class="relative min-h-0" :class="!camera && 'flex-1'">
      <div ref="transcript" class="flex flex-col gap-5 p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        :class="[!camera && 'h-full overflow-y-auto overscroll-contain', canvas && !camera && 'bg-background']"
        role="log" tabindex="0" :aria-label="i18n.t('workspaceTutorConversation')" @scroll.passive="updateScroll">
        <slot />
      </div>
      <Button v-if="!camera && away" variant="secondary" size="sm" class="absolute bottom-3 end-4 shadow-md" @click="jumpToLatest">
        <ArrowDown aria-hidden="true" />{{ i18n.t('workspaceTutorLatest') }}
      </Button>
    </div>
    <slot name="footer" />
  </section>
</template>
