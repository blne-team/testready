<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Sparkles, SquarePen, Trash2 } from '@lucide/vue'
import { formatMediaTime, learningToolLimits, type LessonMediaMoment, type TutorCanvasAction } from '@testready/shared'
import type { HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import TutorComposer from '@/tutor/TutorComposer.vue'
import TutorExchange from '@/tutor/TutorExchange.vue'
import TutorMicrophone from '@/tutor/TutorMicrophone.vue'
import TutorPanel from '@/tutor/TutorPanel.vue'
import TutorSubmissionNotice from '@/tutor/TutorSubmissionNotice.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import ConfirmDelete from './ConfirmDelete.vue'
import type { StudyChat } from './useStudyChat'

/**
 * The tutor beside a lesson, board, course or notebook. It opens on the composer (or the latest chat about a lesson or
 * board); a new chat exists only once its first question is sent. Earlier chats are listed on the course or notebook.
 */
const props = defineProps<{
  chat: StudyChat
  canAsk: boolean
  /** Placeholder for the first question, naming what the tutor is about. */
  prompt: MessageKey
  closable?: boolean
  selectionCount?: number
  transcribe?: (audio: Blob, signal: AbortSignal) => Promise<{ text: string }>
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  discardDrawing?: (output: string) => Promise<boolean>
  seekMedia?: (moment: LessonMediaMoment) => boolean
  pauseMedia?: () => void
}>()
const emit = defineEmits<{ close: []; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const id = useId()
const confirmDelete = ref(false)
const chat = props.chat
const canTranscribe = computed(() => !!props.transcribe && !!session.account?.aiCapabilities.includes('transcription'))
const canSend = computed(() => props.canAsk && chat.contextAvailable.value)
const title = computed(() => !props.canAsk ? i18n.t('workspaceTutorTitle')
  : chat.openId.value ? chat.current.value?.title || i18n.t('learningUntitledChat') : i18n.t('workspaceTutorNewChat'))

function insertTranscript(text: string) {
  chat.fillDraft([chat.draft.value.trim(), text].filter(Boolean).join(' '))
}

function remove() {
  const open = chat.openId.value
  confirmDelete.value = false
  if (open) chat.remove(open)
}
</script>

<template>
  <TutorPanel :id="id" :ref="element => { chat.panel.value = (element ?? undefined) as typeof chat.panel.value }" :title="title"
    :closable="closable" @close="emit('close')">
    <template v-if="canAsk" #actions>
      <Button v-if="chat.openId.value" variant="ghost" size="icon-sm" :disabled="chat.busy.value"
        :aria-label="i18n.t('learningDeleteChat')" :title="i18n.t('learningDeleteChat')" @click="confirmDelete = true">
        <Trash2 aria-hidden="true" />
      </Button>
      <Button v-if="chat.openId.value || chat.moment.value" variant="ghost" size="icon-sm" :disabled="chat.busy.value"
        :aria-label="i18n.t('workspaceTutorNewChat')" :title="i18n.t('workspaceTutorNewChat')" @click="chat.startNew()">
        <SquarePen aria-hidden="true" />
      </Button>
    </template>

    <Empty v-if="!canAsk" class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Sparkles aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('learningTutorOffTitle') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t('learningStudyDenied') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <template v-else>
      <p v-if="chat.page.value?.session.goal" class="text-sm text-muted-foreground wrap-anywhere" dir="auto">{{ chat.page.value.session.goal }}</p>
      <Button v-if="chat.before.value" variant="ghost" size="sm" class="self-start" :disabled="chat.busy.value" @click="chat.readEarlier()">
        {{ i18n.t('personalEarlierTurns') }}
      </Button>
      <TutorExchange v-for="turn in chat.turns.value" :key="turn.index" :question="turn.question" :image="chat.previews.get(turn.index)" :reply="turn.reply"
        :speak="!!transcribe" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing" :seek-media="seekMedia" :pause-media="pauseMedia" />
      <p v-if="chat.openId.value && !chat.page.value && chat.busy.value" class="text-sm text-muted-foreground" role="status">
        {{ i18n.t('personalConversationLoading') }}
      </p>
      <p v-else-if="!chat.turns.value.length && !chat.pending.value && !chat.failed.value" class="text-sm text-muted-foreground">
        {{ i18n.t('learningTutorIntro') }}
      </p>
      <TutorSubmissionNotice :pending="chat.pending.value" :streaming="chat.streaming.value" :steers="chat.steers.value" :failed="chat.failed.value" :busy="chat.busy.value"
        :can-retry="canSend" can-edit @retry="chat.retry()" @edit="chat.editFailed()" />
      <p v-if="chat.controlError.value" role="status" class="text-sm text-muted-foreground">{{ i18n.t(chat.controlError.value) }}</p>
      <p v-if="!chat.contextAvailable.value" class="text-sm text-muted-foreground">{{ i18n.t('workspaceTutorUnavailable') }}</p>
      <WorkspaceNotice v-if="chat.unavailable.value" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
      <WorkspaceNotice v-else-if="chat.message.value && !chat.pending.value && !chat.failed.value" :text="i18n.t(chat.message.value)" tone="error">
        <Button v-if="chat.openId.value && !chat.page.value" variant="outline" size="sm" @click="chat.open(chat.openId.value)">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
    </template>

    <template v-if="canAsk && chat.contextAvailable.value" #footer>
      <TutorComposer :ref="element => { chat.composer.value = (element ?? undefined) as typeof chat.composer.value }"
        v-model="chat.draft.value" v-model:image="chat.attachment.value" :label="i18n.t(chat.turns.value.length ? 'learnPlaceholderAsk' : prompt)"
        :max-length="learningToolLimits.queryChars" :busy="chat.busy.value" :running="!!chat.runId.value" :steering="chat.steering.value" :stopping="chat.stopping.value"
        :disabled="!canSend || !!chat.failed.value" @send="chat.ask()" @stop="chat.stop()">
        <template v-if="selectionCount || chat.moment.value" #context>
          <span v-if="selectionCount">{{ i18n.t('canvasItemsSelected', { n: selectionCount }) }}</span>
          <span v-if="chat.moment.value">{{ i18n.t('lessonMomentAt', { time: formatMediaTime(chat.moment.value.timeMs) }) }}</span>
        </template>
        <template v-if="canTranscribe" #actions>
          <TutorMicrophone :request="transcribe!" :disabled="!canSend || chat.busy.value || !!chat.failed.value"
            @start="pauseMedia?.()" @text="insertTranscript" @denied="emit('denied', $event)" />
        </template>
      </TutorComposer>
    </template>
  </TutorPanel>

  <ConfirmDelete v-model:open="confirmDelete" :title="i18n.t('learningDeleteChatTitle')" :description="i18n.t('learningDeleteChatDescription')"
    :action="i18n.t('learningDeleteChat')" @confirm="remove" />
</template>
