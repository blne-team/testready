<script setup lang="ts">
import type { TutorReply as TutorReplyData } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import TutorReply from './TutorReply.vue'
import TutorQuestion from './TutorQuestion.vue'

defineProps<{
  canvas?: boolean
  question?: string
  image?: string
  reply: TutorReplyData | null
  saveToBoard?: (proposal: string) => Promise<boolean>
  discardDrawing?: (proposal: string) => Promise<boolean>
}>()
const i18n = useI18nStore()
</script>

<template>
  <article class="grid min-w-0 gap-3 @container" :class="{ 'border-b pb-5 last:border-0': canvas }">
    <TutorQuestion :canvas="canvas" :text="question" :image="image" />
    <TutorQuestion :canvas="canvas" v-for="(steer, index) in reply?.steers" :key="index" :text="steer" />
    <span v-if="canvas && reply" class="text-xs font-semibold text-primary">{{ i18n.t('workspaceTutorTitle') }}</span>
    <div v-if="reply" class="grid min-w-0 items-start gap-3" :class="$slots.drawing && '@4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @4xl:gap-6'">
      <slot name="drawing" />
      <TutorReply :reply="reply" :save-to-board="saveToBoard" :discard-drawing="discardDrawing" data-tutor-reply />
    </div>
    <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningReplyUnavailable') }}</p>
    <p v-if="reply?.omittedInlineImages" class="text-xs text-muted-foreground">{{ i18n.t('workspaceTutorImageOmitted') }}</p>
    <slot />
  </article>
</template>
