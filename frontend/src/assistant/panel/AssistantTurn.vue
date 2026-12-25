<script setup lang="ts">
import { Quote } from '@lucide/vue'
import type { AssistantChange } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/text/MarkdownText.vue'
import TurnChanges from './TurnChanges.vue'

/** A question, what was changed for it, and its answer, which may still be on its way. */
defineProps<{ question: string; about: string | null; /** Where the picture shown with it is. */ picture?: string; reply: string | null; changes?: readonly AssistantChange[]; writing?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="grid gap-3" data-turn>
    <div class="ms-8 grid justify-items-end gap-1">
      <p v-if="about" class="flex max-w-full items-start gap-1.5 text-sm text-muted-foreground"><Quote class="mt-1 size-3 shrink-0" aria-hidden="true" /><bdi class="line-clamp-2 wrap-anywhere">{{ about }}</bdi></p>
      <img v-if="picture" :src="picture" :alt="i18n.t('assistantPicture')" class="h-32 max-w-full rounded-lg border bg-muted object-scale-down lg:h-56" />
      <p class="rounded-2xl rounded-ee-sm bg-secondary px-3.5 py-2 text-secondary-foreground wrap-anywhere whitespace-pre-line" dir="auto">{{ question }}</p>
    </div>
    <MarkdownText v-if="reply" :text="reply" :streaming="writing" tutor class="wrap-anywhere" dir="auto" />
    <p v-else-if="!writing" class="text-sm text-muted-foreground">{{ i18n.t(reply === '' ? 'assistantUnfinished' : 'assistantHidden') }}</p>
    <TurnChanges v-if="changes?.length" :changes="changes" :writing="writing" />
    <slot />
  </div>
</template>
