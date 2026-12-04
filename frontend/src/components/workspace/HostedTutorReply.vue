<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LessonMediaMoment, TutorCanvasAction, TutorCitation, TutorReply } from '@exameow/shared'
import MarkdownText from '@/components/common/MarkdownText.vue'
import TutorReadAloud from '@/components/learning/TutorReadAloud.vue'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{
  reply: TutorReply
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  speak?: boolean
  seekMedia?: (moment: LessonMediaMoment) => boolean
  pauseMedia?: () => void
}>()
const applied = ref(false)
const pinned = ref(false)
const saving = ref(false)
const labels = computed(() => props.reply.canvas?.shapes.filter(shape => shape.text.trim()).map(shape => shape.text.trim()).slice(0, 6) ?? [])

async function save(action: TutorCanvasAction) {
  if (!props.reply.canvasOutputId || !props.saveToCanvas || saving.value) return
  saving.value = true
  try {
    if (await props.saveToCanvas(props.reply.canvasOutputId, action)) {
      if (action === 'note') pinned.value = true
      else applied.value = true
    }
  } finally {
    saving.value = false
  }
}
const i18n = useI18nStore()

function openSource(event: MouseEvent, source: TutorCitation) {
  if (source.media && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && props.seekMedia?.(source.media)) {
    event.preventDefault()
  }
}
</script>

<template>
  <div class="min-w-0 [overflow-wrap:anywhere]">
    <MarkdownText v-if="reply.explanation" :text="reply.explanation" :lang="i18n.locale" tutor />
    <TutorReadAloud v-if="speak" :text="reply.explanation" @start="pauseMedia?.()" />
    <ul v-if="reply.images?.length" class="space-y-3" :class="{ 'mt-3': reply.explanation }">
      <li v-for="image in reply.images" :key="image.src">
        <figure v-if="image.kind === 'inline'">
          <img :src="image.src" :alt="image.alt || i18n.t('workspaceTutorImage')" loading="lazy" decoding="async"
            class="max-h-80 max-w-full rounded-lg object-contain" />
          <figcaption v-if="image.alt" class="mt-1 text-xs text-[rgb(var(--md-on-surface-variant))]">{{ image.alt }}</figcaption>
        </figure>
        <a v-else :href="image.src" target="_blank" rel="noopener noreferrer" class="text-[rgb(var(--md-primary))] underline underline-offset-2">
          {{ image.alt || i18n.t('workspaceTutorImageLink') }}
        </a>
      </li>
    </ul>
    <section v-if="reply.canvas && reply.canvasOutputId && saveToCanvas" class="my-4 grid gap-2 rounded-lg border border-[rgb(var(--md-outline-variant))] p-3">
      <h3 class="font-semibold">{{ i18n.t('canvasProposal') }}</h3>
      <p class="text-sm">{{ i18n.t('canvasProposalCount', { added: reply.canvas.shapes.length, edited: reply.canvas.updates.length }) }}</p>
      <p v-if="labels.length" class="break-words text-sm">{{ labels.join(' · ') }}</p>
      <div><button type="button" class="btn-filled" :disabled="applied || saving" @click="save('drawing')">{{ i18n.t(applied ? 'canvasApplied' : 'canvasApply') }}</button></div>
    </section>
    <div v-if="saveToCanvas && reply.canvasOutputId && reply.explanation" class="my-2">
      <button type="button" class="btn-text" :disabled="pinned || saving" @click="save('note')">{{ i18n.t(pinned ? 'canvasPinned' : 'canvasPin') }}</button>
    </div>
    <section v-if="reply.citations?.length" class="mt-4 border-t border-[rgb(var(--md-outline-variant))] pt-3 text-sm">
      <h3 class="mb-1 font-medium">{{ i18n.t('workspaceTutorSources') }}</h3>
      <ul class="space-y-1">
        <li v-for="source in reply.citations" :key="source.number">
          <a :href="source.href" :target="source.media ? undefined : '_blank'" rel="noopener noreferrer" class="text-[rgb(var(--md-primary))] underline underline-offset-2"
            @click="openSource($event, source)">
            [{{ source.number }}] {{ [source.title, source.edition, source.locator].filter(Boolean).join(' · ') }}
          </a>
        </li>
      </ul>
    </section>
  </div>
</template>
