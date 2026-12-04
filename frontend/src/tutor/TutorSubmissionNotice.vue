<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { MessageKey } from '@/i18n/messages'
import type { TutorPrompt } from './useTutorConversation'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import TutorQuestion from './TutorQuestion.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

const props = defineProps<{
  pending?: TutorPrompt
  /** Reply text streamed so far; citations are resolved when the reply is recorded. */
  streaming?: string
  failed?: { prompt: TutorPrompt; message: MessageKey; retryable: boolean }
  busy: boolean
  canRetry?: boolean
  canEdit?: boolean
}>()
const emit = defineEmits<{ retry: []; edit: [] }>()
const i18n = useI18nStore()
const streamedText = computed(() => props.streaming?.replace(/\[\[source:\d+\]\]/g, '') ?? '')
const notice = ref<InstanceType<typeof WorkspaceNotice>>()

watch(() => props.failed, async failure => {
  if (!failure) return
  await nextTick()
  const element: HTMLElement | undefined = notice.value?.$el
  element?.focus()
})
</script>

<template>
  <div v-if="pending || failed" class="tutor-turn">
    <TutorQuestion :text="(pending ?? failed?.prompt)?.text" :image="(pending ?? failed?.prompt)?.attachment?.preview" />
    <template v-if="pending">
      <div v-if="streamedText" class="tutor-reply" aria-busy="true">
        <MarkdownText :text="streamedText" :lang="i18n.locale" streaming tutor />
      </div>
      <p class="tutor-meta" role="status">{{ i18n.t('searchAiThinking') }}</p>
    </template>
    <WorkspaceNotice v-else-if="failed" ref="notice" :text="i18n.t(failed.message)" tone="error" tabindex="-1">
      <button v-if="failed.retryable && canRetry" class="btn-text" type="button" :disabled="busy" @click="emit('retry')">{{ i18n.t('savedRetry') }}</button>
      <button v-if="canEdit" class="btn-text" type="button" :disabled="busy" @click="emit('edit')">{{ i18n.t('workspaceTutorEditQuestion') }}</button>
    </WorkspaceNotice>
  </div>
</template>
