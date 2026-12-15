<script setup lang="ts">
import { watch } from 'vue'
import { FilePlus2, X } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { InputGroupButton } from '@/ui/components/input-group'
import { silenceSpeech } from '@/ui/speechOutput'
import TutorInput from '@/tutor/TutorInput.vue'
import type { LearningConversation } from './useLearningConversation'

const props = defineProps<{ tutor: LearningConversation; prompt: 'learningAskLecture' | 'learningAskBoard' }>()
const { conversation, tutorOpen, newPage, stepFocus } = props.tutor
const i18n = useI18nStore()
watch([conversation.failed, conversation.message, conversation.controlError, conversation.unavailable], values => {
  if (values.some(Boolean)) tutorOpen.value = true
})
watch(conversation.pending, prompt => {
  if (!prompt) return
  tutorOpen.value = true
  // Let the keyboard give the drawing its space back after sending.
  const input = document.activeElement
  if (input instanceof HTMLTextAreaElement && input.closest('[data-board-tutor]') && matchMedia('(pointer: coarse)').matches) input.blur()
})
</script>

<template>
  <section data-board-tutor class="pointer-events-auto min-w-0 rounded-3xl border bg-background shadow-lg focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20"
    :aria-label="i18n.t('workspaceTutorTitle')">
    <div @focusin="silenceSpeech">
      <TutorInput :conversation="conversation" :prompt="prompt" compact>
        <template v-if="$slots.context || newPage || stepFocus" #context>
          <button v-if="stepFocus" type="button" class="flex items-center gap-1 text-primary" :aria-label="i18n.t('overlayClose')" @click="stepFocus = undefined">
            {{ i18n.t('boardTaughtStep', { n: stepFocus.step, total: stepFocus.total }) }} <X class="size-4" aria-hidden="true" />
          </button>
          <span v-if="newPage" class="font-medium text-primary">{{ i18n.t('boardNewTeachingPage') }}</span>
          <slot v-if="!stepFocus" name="context" />
        </template>
        <template v-if="!conversation.busy.value" #actions>
          <InputGroupButton type="button" size="icon-sm" :aria-pressed="newPage" :disabled="!!conversation.failed.value"
            :title="i18n.t('boardNewTeachingPage')" :aria-label="i18n.t('boardNewTeachingPage')" :class="{ 'bg-primary/10 text-primary': newPage }"
            @click="newPage = !newPage">
            <FilePlus2 aria-hidden="true" />
          </InputGroupButton>
        </template>
      </TutorInput>
    </div>
  </section>
</template>
