<script setup lang="ts">
import { ref } from 'vue'
import { Check, Undo2 } from '@lucide/vue'
import type { TutorReply } from '@testready/shared'
import MarkdownText from '@/ui/MarkdownText.vue'
import ReadAloud from './ReadAloud.vue'
import { useCitationSheet } from './citations'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{
  reply: TutorReply
  saveToBoard?: (proposal: string) => Promise<boolean>
  discardDrawing?: (proposal: string) => Promise<boolean>
}>()
const i18n = useI18nStore()
const citations = useCitationSheet()
const saving = ref(false)
async function apply(change: (id: string) => Promise<boolean>) {
  if (!props.reply.proposalId || saving.value) return
  saving.value = true
  try {
    await change(props.reply.proposalId)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="max-w-[72ch] min-w-0 leading-relaxed wrap-anywhere">
    <p v-if="reply.pageNotCreated" class="text-sm font-medium">{{ i18n.t('boardPageNotCreated') }}</p>
    <MarkdownText v-if="reply.explanation" :text="reply.explanation" :lang="i18n.locale" tutor />
    <p v-else-if="!reply.drawing && reply.proposalId && !reply.proposal && !reply.images?.length" class="text-sm text-muted-foreground">
      {{ i18n.t('boardTutorDrew') }}
    </p>
    <ReadAloud v-if="reply.explanation" :text="reply.explanation" :locale="i18n.locale" />
    <ul v-if="reply.images?.length" class="space-y-3" :class="{ 'mt-3': reply.explanation }">
      <li v-for="image in reply.images" :key="image.src">
        <figure>
          <img :src="image.src" :alt="image.alt || i18n.t('workspaceTutorImage')" loading="lazy" decoding="async"
            class="max-h-80 max-w-full rounded-lg object-contain" />
          <figcaption v-if="image.alt" class="mt-1 text-xs text-muted-foreground">{{ image.alt }}</figcaption>
        </figure>
      </li>
    </ul>
    <section v-if="reply.proposal && reply.proposalId && saveToBoard" class="my-3 grid gap-2" :aria-label="i18n.t('boardProposal')">
      <div class="flex flex-wrap gap-2">
        <Button size="sm" class="pointer-coarse:h-10" :disabled="saving" @click="apply(saveToBoard)">
          <Check aria-hidden="true" />{{ i18n.t('boardKeep') }}
        </Button>
        <Button v-if="discardDrawing" size="sm" class="pointer-coarse:h-10" variant="outline" :disabled="saving" @click="apply(discardDrawing)">
          <Undo2 aria-hidden="true" />{{ i18n.t('boardUndoAll') }}
        </Button>
      </div>
    </section>
    <section v-if="reply.citations?.length" class="mt-4 border-t pt-3 text-sm">
      <h3 class="mb-1 font-medium">{{ i18n.t('workspaceTutorSources') }}</h3>
      <ul class="space-y-1">
        <li v-for="citation in reply.citations" :key="citation.number">
          <button type="button" class="text-start text-primary underline underline-offset-2 wrap-anywhere" @click="citations.open({ source: citation.source, number: citation.number })">
            [{{ citation.number }}] {{ [citation.title, citation.edition, citation.locator].filter(Boolean).join(' · ') }}
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
