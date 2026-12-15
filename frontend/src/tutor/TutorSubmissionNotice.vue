<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { computed, nextTick, ref, watch } from 'vue'
import { tutorCitationMarks } from '@testready/shared'
import type { TutorPrompt } from './useConversation'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import TutorQuestion from './TutorQuestion.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'

const props = defineProps<{
  pending?: TutorPrompt
  steers?: string[]
  /** Reply text streamed so far; citations are resolved when the reply is recorded. */
  streaming?: string
  failed?: { prompt: TutorPrompt; message: RequestMessage; retryable: boolean }
  busy: boolean
  canvas?: boolean
  canRetry?: boolean
  canEdit?: boolean
}>()
const emit = defineEmits<{ retry: []; edit: [] }>()
const i18n = useI18nStore()
const streamedText = computed(() => props.streaming?.replace(tutorCitationMarks.sources, '') ?? '')
const notice = ref<HTMLElement>()

watch(() => props.failed, async failure => {
  if (!failure) return
  await nextTick()
  notice.value?.focus()
})
</script>

<template>
  <div v-if="pending || failed" class="grid min-w-0 gap-3">
    <TutorQuestion :canvas="canvas" :text="(pending ?? failed?.prompt)?.text" :image="(pending ?? failed?.prompt)?.attachment?.preview" />
    <template v-if="pending">
      <TutorQuestion v-for="(steer, index) in steers" :canvas="canvas" :key="index" :text="steer" />
      <slot />
      <div v-if="streamedText" class="max-w-[72ch] min-w-0 leading-relaxed wrap-anywhere" aria-busy="true">
        <MarkdownText :text="streamedText" :lang="i18n.locale" streaming tutor />
      </div>
      <p class="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner aria-hidden="true" />{{ i18n.t('searchAiThinking') }}</p>
    </template>
    <div v-else-if="failed" ref="notice" tabindex="-1" class="outline-none">
      <WorkspaceNotice :text="i18n.t(failed.message)" tone="error">
        <Button v-if="failed.retryable && canRetry" variant="outline" size="sm" :disabled="busy" @click="emit('retry')">{{ i18n.t('commonRetry') }}</Button>
        <Button v-if="canEdit" variant="ghost" size="sm" :disabled="busy" @click="emit('edit')">{{ i18n.t('workspaceTutorEditQuestion') }}</Button>
      </WorkspaceNotice>
    </div>
  </div>
</template>
