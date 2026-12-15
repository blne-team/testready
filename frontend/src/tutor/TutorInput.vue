<script setup lang="ts">
import { computed } from 'vue'
import { tutorLimits } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import TutorComposer from './TutorComposer.vue'
import TutorMicrophone from './TutorMicrophone.vue'
import type { Conversation } from './useConversation'

const props = defineProps<{
  conversation: Conversation
  prompt: TextKey
  firstRequest?: boolean
  suggestions?: readonly TextKey[]
  compact?: boolean
}>()
const { conversation } = props
const session = useHostedSession()
const i18n = useI18nStore()
/** The microphone is offered for every kind of conversation once the site configures transcription. */
const canTranscribe = computed(() => session.siteAi.capabilities.includes('transcription'))
/** A conversation that begins with the kind's first request takes follow-ups once it has begun. */
const begun = computed(() => !props.firstRequest || conversation.turns.value.length > 0)
const canSend = computed(() => conversation.available.value && begun.value && !conversation.unavailable.value)

function insertTranscript(text: string) {
  conversation.fillDraft([conversation.draft.value.trim(), text].filter(Boolean).join(' '))
}

/** Starts another conversation once this one is full. */
function another() {
  if (!conversation.startNew()) return
  if (props.firstRequest) conversation.ask({ text: '' })
  else conversation.focus()
}
</script>

<template>
  <div v-if="conversation.full.value" class="flex flex-wrap items-center gap-2 border-t p-3">
    <p class="text-sm text-muted-foreground">{{ i18n.t('workspaceTutorFull') }}</p>
    <Button variant="outline" size="sm" :disabled="conversation.busy.value" @click="another">{{ i18n.t('workspaceTutorNew') }}</Button>
  </div>
  <TutorComposer v-else-if="conversation.available.value" :ref="element => { conversation.composer.value = (element ?? undefined) as typeof conversation.composer.value }"
    :compact="compact" v-model="conversation.draft.value" v-model:image="conversation.attachment.value" :label="i18n.t(conversation.turns.value.length ? 'learnPlaceholderAsk' : prompt)"
    :max-length="tutorLimits.questionChars" :busy="conversation.busy.value" :running="!!conversation.runId.value" :steering="conversation.steering.value" :stopping="conversation.stopping.value"
    :disabled="(!canSend || !!conversation.failed.value) && !conversation.runId.value" @send="conversation.ask()" @stop="conversation.stop()">
    <template v-if="$slots.context" #context><slot name="context" /></template>
    <template v-if="canTranscribe || $slots.actions" #actions>
      <slot name="actions" />
      <TutorMicrophone v-if="canTranscribe" :request="conversation.transcribe" :disabled="!canSend || conversation.busy.value || !!conversation.failed.value" @text="insertTranscript" />
    </template>
    <template v-if="suggestions?.length && conversation.turns.value.length === 1" #tools>
      <Button v-for="suggestion in suggestions" :key="suggestion" variant="secondary" size="sm" class="h-auto min-h-8 whitespace-normal"
        :disabled="conversation.busy.value || !!conversation.failed.value" @click="conversation.fillDraft(i18n.t(suggestion))">{{ i18n.t(suggestion) }}</Button>
    </template>
  </TutorComposer>
</template>
