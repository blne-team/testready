<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { Ellipsis, Pencil, Target, Trash2 } from '@lucide/vue'
import { learningLimits, type LearningBoard as BoardDetails, type BoardContent } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@/ui/components/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/components/popover'
import { Textarea } from '@/ui/components/textarea'
import { domainIcons as domain } from '@/ui/domainIcons'
import { boardConnection, learning } from '../api'
import { useLearningConversation } from '../conversations/useLearningConversation'
import LearningBoard from '../LearningBoard.vue'
import { useLearningAccess, useLearningOverview } from '../learningContext'
import { boardRoute, overviewRoute, recordsRoute } from '../routes'
import StudyLayout from '../StudyLayout.vue'
import { useLearningStore } from '../store'
import { usePracticeStart } from '@/app/practiceHandoff'
import BoardMaterialsMenu from './BoardMaterialsMenu.vue'
import RenameDialog from './RenameDialog.vue'

/**
 * A learner's own board with its goal and tutor. The learning's materials open on it as document viewers; the tutor is
 * asked about the selection or a document page in the conversation that is open, and its drawings are kept or discarded.
 */
const props = defineProps<{ details: BoardDetails; initialContent: BoardContent }>()
const overview = useLearningOverview()
const { canAsk, canPractise } = useLearningAccess()
const i18n = useI18nStore()
const router = useRouter()
const overviews = useLearningStore()
const { busy, message, run } = useRequestTask()
const details = shallowRef(props.details)
const learningId = props.details.learningId
const boardId = props.details.id
/** A Mistake board offers a retry of the learner's open mistakes in the learning, as one practice attempt. */
const retry = usePracticeStart()
const goal = ref(props.details.goal)
const goalOpen = ref(false)
const renaming = ref(false)
const deleting = ref(false)
const removing = ref(false)
const board = useTemplateRef<InstanceType<typeof LearningBoard>>('board')
const connection = boardConnection(learningId, { id: boardId, content: props.initialContent })
const tutor = useLearningConversation({
  learningId, place: { boardId }, link: id => boardRoute(learningId, boardId, id), board: () => board.value,
})
/** The learner's layer of the board, made again only when what it holds changes. */
const learnerLayer = computed(() => ({
  key: `board:${boardId}`, connection, tutor, canAsk: canAsk.value, readonly: removing.value, citedSections: overview.value.sections,
  notice: message.value ?? undefined,
}))
const citationPlaces = { board: { kind: 'board', learningId, boardId } } as const
watch(goalOpen, open => { if (open) goal.value = details.value.goal })

function saveDetails(changes: { title?: string; goal?: string }, done: () => void) {
  void run(async signal => {
    try {
      const { board: saved } = await learning.saveBoard(learningId, boardId, { ...details.value, ...changes }, signal)
      if (signal.aborted) return
      details.value = { ...details.value, ...saved }
      overviews.saveBoard(learningId, saved)
      done()
    } catch (error) {
      if (!(error instanceof HostedRequestError && error.code === 'details_changed')) throw error
      const { details: current } = await learning.board(learningId, boardId, signal)
      if (signal.aborted) return
      details.value = current
      overviews.saveBoard(learningId, current)
      message.value = 'boardDetailsChanged'
    }
  }, 'boardDetailsError')
}

function remove() {
  removing.value = true
  void run(async signal => {
    board.value?.finishEditing()
    if (!await board.value?.flush()) {
      message.value = 'boardSaveError'
      return
    }
    await learning.removeBoard(learningId, boardId, signal)
    if (signal.aborted) return
    overviews.removeBoard(learningId, boardId)
    await router.push(overviewRoute(learningId))
  }, 'boardDeleteError').finally(() => { removing.value = false })
}
</script>

<template>
  <StudyLayout :tutor="tutor" :can-ask="canAsk">
    <template #title><h1 class="truncate font-medium" dir="auto">{{ details.title }}</h1></template>
    <template #actions>
      <Popover v-model:open="goalOpen">
        <PopoverTrigger as-child>
          <Button variant="ghost" size="sm" :aria-label="i18n.t('boardStudyGoal')">
            <Target aria-hidden="true" /><span class="max-w-48 truncate max-md:sr-only">{{ details.goal || i18n.t('boardAddGoal') }}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" class="w-80 max-w-[calc(100vw-2rem)]">
          <form class="grid gap-3" @submit.prevent="saveDetails({ goal: goal.trim() }, () => { goalOpen = false })">
            <Field>
              <FieldLabel for="board-goal">{{ i18n.t('boardStudyGoal') }}</FieldLabel>
              <Textarea id="board-goal" v-model="goal" rows="3" dir="auto" :maxlength="learningLimits.goal" :disabled="busy" />
            </Field>
            <p class="text-xs text-muted-foreground">{{ i18n.t('boardGoalHint') }}</p>
            <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
            <Button type="submit" size="sm" class="justify-self-end" :disabled="busy">{{ i18n.t('boardSaveDetails') }}</Button>
          </form>
        </PopoverContent>
      </Popover>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('boardActions')"><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem @select="renaming = true"><Pencil aria-hidden="true" />{{ i18n.t('learningRename') }}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" @select="deleting = true"><Trash2 aria-hidden="true" />{{ i18n.t('boardDelete') }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
    <template v-if="details.mistakes" #toolbar>
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-background px-3 py-1.5">
        <p class="text-xs text-muted-foreground">{{ i18n.t('learningMistakeBoardLegend') }}</p>
        <div class="flex flex-wrap items-center gap-2">
          <Button as-child size="sm" variant="ghost" class="pointer-coarse:h-11">
            <RouterLink :to="recordsRoute(learningId)"><domain.checkpointResults aria-hidden="true" />{{ i18n.t('learningRecords') }}</RouterLink>
          </Button>
          <Button v-if="canPractise" size="sm" variant="outline" class="pointer-coarse:h-11" :disabled="retry.busy.value" @click="retry.start({ learningId, mode: 'mistakes' })">
            <domain.myPractice aria-hidden="true" />{{ i18n.t('practiceRetryMistakes') }}
          </Button>
        </div>
        <WorkspaceNotice v-if="retry.message.value" class="basis-full" :text="i18n.t(retry.message.value)" tone="error" />
      </div>
    </template>
    <template #board>
      <LearningBoard ref="board" :label="i18n.t('board')" :learner="learnerLayer" :citation-places="citationPlaces">
        <template #tools>
          <BoardMaterialsMenu :sections="overview.sections" :materials="overview.materials"
            :disabled="!board?.ready" @document="page => board?.showDocument(page)" />
        </template>
      </LearningBoard>
    </template>
  </StudyLayout>
  <RenameDialog v-model:open="renaming" title="boardRename" label="boardTitle" :value="details.title" :busy="busy" :error="message"
    @save="title => saveDetails({ title }, () => { renaming = false })" />
  <ConfirmAction destructive v-model:open="deleting" :title="i18n.t('boardDeleteTitle', { title: details.title })" :description="i18n.t('boardDeleteDescription')"
    :confirm-label="i18n.t('boardDelete')" :busy="busy" :error="message && i18n.t(message)" @confirm="remove" />
</template>
