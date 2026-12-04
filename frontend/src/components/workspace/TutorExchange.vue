<script setup lang="ts">
import type { LessonMediaMoment, TutorCanvasAction, TutorReply } from '@exameow/shared'
import { useI18nStore } from '@/stores/i18n'
import HostedTutorReply from './HostedTutorReply.vue'
import TutorQuestion from './TutorQuestion.vue'

defineProps<{
  question?: string
  image?: string
  reply: TutorReply | null
  speak?: boolean
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  seekMedia?: (moment: LessonMediaMoment) => boolean
  pauseMedia?: () => void
}>()
const i18n = useI18nStore()
</script>

<template>
  <div class="tutor-turn">
    <TutorQuestion :text="question" :image="image" />
    <HostedTutorReply v-if="reply" :reply="reply" :speak="speak" :save-to-canvas="saveToCanvas"
      :seek-media="seekMedia" :pause-media="pauseMedia" class="tutor-reply" data-tutor-reply />
    <p v-else class="tutor-meta">{{ i18n.t('personalReplyUnavailable') }}</p>
    <p v-if="reply?.omittedInlineImages" class="tutor-meta">{{ i18n.t('workspaceTutorImageOmitted') }}</p>
    <slot />
  </div>
</template>
