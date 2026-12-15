<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue'
import { ChevronDown, Sparkles, SquarePen, Trash2 } from '@lucide/vue'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import TutorThreads from './TutorThreads.vue'
import TutorInput from './TutorInput.vue'
import TutorExchange from './TutorExchange.vue'
import TutorPanel from './TutorPanel.vue'
import TutorActivity from './TutorActivity.vue'
import TutorTurnReport from './TutorTurnReport.vue'
import type { TranscriptCamera } from './layout'
import type { BoardProposal } from '@testready/shared'
import type { Conversation } from './useConversation'

/**
 * The one view of a tutor conversation, for Search, Practice and Learning. Its heading opens the place's earlier
 * conversations, so each is found where it is about; it starts a new one and deletes the open one. A conversation that
 * reached its turn limit offers another. With `firstRequest` a conversation begins with the kind's own first request,
 * which the page asks on the learner's behalf (`Conversation.resume`), and the learner follows up; without it the learner
 * asks first. `suggestions` fill the composer after the first reply. A citation opens in a sheet beside the conversation.
 */
const props = defineProps<{
  conversation: Conversation
  canvas?: boolean
  camera?: TranscriptCamera
  /** Whether the learner may ask: the tutor is assigned to them and the place allows it. */
  canAsk: boolean
  /** A transcript without a prompt leaves the composer on the board. */
  prompt?: TextKey
  /** What the tutor offers, shown while the conversation is empty. */
  intro?: TextKey
  firstRequest?: boolean
  reportable?: boolean
  suggestions?: readonly TextKey[]
  saveToBoard?: (proposal: string) => Promise<boolean>
  discardDrawing?: (proposal: string) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()
defineSlots<{
  context?: () => unknown
  drawing?: (props: { drawing: BoardProposal; turn: number; proposed: boolean }) => unknown
  preview?: () => unknown
}>()
const i18n = useI18nStore()
const session = useHostedSession()
const id = useId()
const confirmDelete = ref(false)
const { conversation } = props
const panel = useTemplateRef<InstanceType<typeof TutorPanel>>('panel')
// Switching between the canvas and the phone column can mount and retire views in the same update.
onMounted(() => { conversation.view.value = panel.value ?? undefined })
onBeforeUnmount(() => {
  if (conversation.view.value === panel.value) conversation.view.value = undefined
})

const title = computed(() => {
  if (props.canvas) return i18n.t('learningChats')
  if (conversation.openId.value) return conversation.summary.value?.title || i18n.t('learningUntitledChat')
  return i18n.t(props.canAsk ? 'workspaceTutorNewChat' : 'workspaceTutorTitle')
})

const showHistory = computed(() => !props.prompt && !conversation.openId.value && !conversation.pending.value && !conversation.failed.value)

function remove(done: () => void) {
  if (conversation.openId.value) conversation.remove(conversation.openId.value, done)
}

function startNew() {
  if (!conversation.startNew()) return
  if (!props.prompt) emit('close')
  if (props.firstRequest) conversation.resume()
  else conversation.focus()
}
</script>

<template>
  <TutorPanel :id="id" :camera="camera" :canvas="canvas" ref="panel" @close="emit('close')">
    <template #title>
      <template v-if="showHistory">{{ title }}</template>
      <DropdownMenu v-else>
        <DropdownMenuTrigger as-child>
          <button type="button" class="flex max-w-full min-w-0 items-center gap-1 rounded-md px-1 py-0.5 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            :title="i18n.t('learningChats')">
            <span class="truncate">{{ title }}</span><ChevronDown class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="max-h-(--reka-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
          <DropdownMenuLabel>{{ i18n.t('learningChats') }}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <TutorThreads :conversation="conversation" menu />
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
    <template v-if="canAsk || conversation.openId.value" #actions>
      <Button v-if="conversation.openId.value" variant="ghost" size="icon-sm" :disabled="conversation.busy.value"
        :aria-label="i18n.t('learningDeleteChat')" :title="i18n.t('learningDeleteChat')" @click="confirmDelete = true">
        <Trash2 aria-hidden="true" />
      </Button>
      <Button v-if="canAsk && (conversation.openId.value || conversation.failed.value || conversation.unavailable.value)" variant="ghost" size="icon-sm" :disabled="conversation.busy.value"
        :aria-label="i18n.t('workspaceTutorNewChat')" :title="i18n.t('workspaceTutorNewChat')" @click="startNew">
        <SquarePen aria-hidden="true" />
      </Button>
    </template>

    <Empty v-if="!canAsk && !conversation.openId.value" class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Sparkles aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('learningTutorOffTitle') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t(session.account?.tutorModel ? 'learningStudyDenied' : 'tutorNoModel') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <template v-else>
      <Button v-if="conversation.before.value" variant="ghost" size="sm" class="self-start" :disabled="conversation.busy.value" @click="conversation.readEarlier()">
        {{ i18n.t('learningEarlierTurns') }}
      </Button>
      <TutorExchange v-for="turn in conversation.turns.value" :key="turn.id" :canvas="canvas" :data-turn="turn.index" :question="turn.question ?? undefined" :image="conversation.previews.get(turn.index)" :reply="turn.reply"
        :save-to-board="saveToBoard" :discard-drawing="discardDrawing">
        <template v-if="turn.reply?.proposal || turn.reply?.drawing" #drawing>
          <slot name="drawing" :turn="turn.index" :proposed="!!turn.reply.proposal" :drawing="(turn.reply.proposal ?? turn.reply.drawing)!" />
        </template>
        <TutorTurnReport v-if="reportable && turn.reply" :turn="turn" :busy="conversation.busy.value" :run="conversation.run" :report="conversation.report" />
      </TutorExchange>
      <div v-if="showHistory" class="grid gap-1">
        <TutorThreads :conversation="conversation" />
      </div>
      <p v-else-if="conversation.openId.value && !conversation.summary.value && conversation.busy.value && !conversation.pending.value" class="text-sm text-muted-foreground" role="status">
        {{ i18n.t('learningChatLoading') }}
      </p>
      <p v-else-if="intro && canAsk && !conversation.turns.value.length && !conversation.pending.value && !conversation.failed.value" class="text-sm text-muted-foreground">
        {{ i18n.t(intro) }}
      </p>
      <TutorActivity :conversation="conversation" :canvas="canvas" :can-ask="canAsk" :first-request="firstRequest">
        <slot name="preview" />
      </TutorActivity>
    </template>

    <template v-if="canAsk && prompt" #footer>
      <TutorInput :conversation="conversation" :prompt="prompt" :first-request="firstRequest" :suggestions="suggestions">
        <template v-if="$slots.context" #context><slot name="context" /></template>
      </TutorInput>
    </template>
  </TutorPanel>

  <ConfirmAction v-model:open="confirmDelete" :title="i18n.t('learningDeleteChatTitle')" :description="i18n.t('learningDeleteChatDescription')"
    :confirm-label="i18n.t('learningDeleteChat')" :busy="conversation.busy.value" :error="conversation.message.value && i18n.t(conversation.message.value)" @confirm="remove" />
</template>
