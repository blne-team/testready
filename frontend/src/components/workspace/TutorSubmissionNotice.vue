<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { MessageKey } from '@/config/copy'
import type { TutorPrompt } from '@/composables/useTutorConversation'
import { useI18nStore } from '@/stores/i18n'
import TutorQuestion from './TutorQuestion.vue'
import WorkspaceNotice from './WorkspaceNotice.vue'

const props = defineProps<{
  pending?: TutorPrompt
  failed?: { prompt: TutorPrompt; message: MessageKey; retryable: boolean }
  busy: boolean
  canRetry?: boolean
  canEdit?: boolean
}>()
const emit = defineEmits<{ retry: []; edit: [] }>()
const i18n = useI18nStore()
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
    <p v-if="pending" class="tutor-meta" role="status">{{ i18n.t('searchAiThinking') }}</p>
    <WorkspaceNotice v-else-if="failed" ref="notice" :text="i18n.t(failed.message)" tone="error" tabindex="-1">
      <button v-if="failed.retryable && canRetry" class="btn-text" type="button" :disabled="busy" @click="emit('retry')">{{ i18n.t('savedRetry') }}</button>
      <button v-if="canEdit" class="btn-text" type="button" :disabled="busy" @click="emit('edit')">{{ i18n.t('workspaceTutorEditQuestion') }}</button>
    </WorkspaceNotice>
  </div>
</template>
