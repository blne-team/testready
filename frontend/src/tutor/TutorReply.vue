<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, PenTool, StickyNote } from '@lucide/vue'
import type { LessonMediaMoment, TutorCanvasAction, TutorCitation, TutorReply } from '@testready/shared'
import MarkdownText from '@/ui/MarkdownText.vue'
import TutorReadAloud from './TutorReadAloud.vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{
  reply: TutorReply
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  speak?: boolean
  seekMedia?: (moment: LessonMediaMoment) => boolean
  pauseMedia?: () => void
}>()
const i18n = useI18nStore()
const applied = ref(false)
const pinned = ref(false)
const saving = ref(false)
const labels = computed(() => props.reply.canvas?.shapes.filter(shape => shape.text.trim()).map(shape => shape.text.trim()).slice(0, 6) ?? [])
const canSave = computed(() => !!props.reply.canvasOutputId && !!props.saveToCanvas)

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

function openSource(event: MouseEvent, source: TutorCitation) {
  if (source.media && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && props.seekMedia?.(source.media)) {
    event.preventDefault()
  }
}
</script>

<template>
  <div class="max-w-[72ch] min-w-0 leading-relaxed wrap-anywhere">
    <MarkdownText v-if="reply.explanation" :text="reply.explanation" :lang="i18n.locale" tutor />
    <TutorReadAloud v-if="speak" :text="reply.explanation" @start="pauseMedia?.()" />
    <ul v-if="reply.images?.length" class="space-y-3" :class="{ 'mt-3': reply.explanation }">
      <li v-for="image in reply.images" :key="image.src">
        <figure v-if="image.kind === 'inline'">
          <img :src="image.src" :alt="image.alt || i18n.t('workspaceTutorImage')" loading="lazy" decoding="async"
            class="max-h-80 max-w-full rounded-lg object-contain" />
          <figcaption v-if="image.alt" class="mt-1 text-xs text-muted-foreground">{{ image.alt }}</figcaption>
        </figure>
        <a v-else :href="image.src" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">
          {{ image.alt || i18n.t('workspaceTutorImageLink') }}
        </a>
      </li>
    </ul>
    <section v-if="reply.canvas && canSave" class="my-4 grid gap-2 rounded-lg border bg-muted/40 p-3">
      <h3 class="text-sm font-semibold">{{ i18n.t('canvasProposal') }}</h3>
      <p class="text-sm text-muted-foreground">{{ i18n.t('canvasProposalCount', { added: reply.canvas.shapes.length, edited: reply.canvas.updates.length }) }}</p>
      <p v-if="labels.length" class="text-sm wrap-break-word">{{ labels.join(' · ') }}</p>
      <div>
        <Button size="sm" :disabled="applied || saving" @click="save('drawing')">
          <Check v-if="applied" aria-hidden="true" /><PenTool v-else aria-hidden="true" />{{ i18n.t(applied ? 'canvasApplied' : 'canvasApply') }}
        </Button>
      </div>
    </section>
    <div v-if="canSave && reply.explanation" class="my-2">
      <Button variant="ghost" size="sm" class="-ms-2" :disabled="pinned || saving" @click="save('note')">
        <Check v-if="pinned" aria-hidden="true" /><StickyNote v-else aria-hidden="true" />{{ i18n.t(pinned ? 'canvasPinned' : 'canvasPin') }}
      </Button>
    </div>
    <section v-if="reply.citations?.length" class="mt-4 border-t pt-3 text-sm">
      <h3 class="mb-1 font-medium">{{ i18n.t('workspaceTutorSources') }}</h3>
      <ul class="space-y-1">
        <li v-for="source in reply.citations" :key="source.number">
          <a :href="source.href" :target="source.media ? undefined : '_blank'" rel="noopener noreferrer" class="text-primary underline underline-offset-2"
            @click="openSource($event, source)">
            [{{ source.number }}] {{ [source.title, source.edition, source.locator].filter(Boolean).join(' · ') }}
          </a>
        </li>
      </ul>
    </section>
  </div>
</template>
