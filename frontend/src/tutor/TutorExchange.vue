<script setup lang="ts">
import type { RecordingMoment, TutorCanvasAction, TutorReply as TutorReplyData } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import TutorReply from './TutorReply.vue'
import TutorQuestion from './TutorQuestion.vue'

defineProps<{
  question?: string
  image?: string
  reply: TutorReplyData | null
  speak?: boolean
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  discardDrawing?: (output: string) => Promise<boolean>
  seekMedia?: (moment: RecordingMoment) => boolean
  pauseMedia?: () => void
}>()
const i18n = useI18nStore()
</script>

<template>
  <div class="grid min-w-0 gap-3">
    <TutorQuestion :text="question" :image="image" />
    <TutorQuestion v-for="(steer, index) in reply?.steers" :key="index" :text="steer" />
    <TutorReply v-if="reply" :reply="reply" :speak="speak" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing"
      :seek-media="seekMedia" :pause-media="pauseMedia" data-tutor-reply />
    <p v-else class="text-sm text-muted-foreground">{{ i18n.t('learningReplyUnavailable') }}</p>
    <p v-if="reply?.omittedInlineImages" class="text-xs text-muted-foreground">{{ i18n.t('workspaceTutorImageOmitted') }}</p>
    <slot />
  </div>
</template>
