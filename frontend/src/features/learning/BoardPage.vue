<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Ellipsis, MessageCircleQuestion, Pencil, Target, Trash2 } from '@lucide/vue'
import { learningLimits, type LearningBoard, type LearningCanvas } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@/ui/components/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/components/popover'
import { Textarea } from '@/ui/components/textarea'
import { learning, studyCanvas } from './api'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import { useSlideDecks } from './canvas/slide-decks'
import StudyMaterialCards from './StudyMaterialCards.vue'
import BoardMaterialsMenu from './BoardMaterialsMenu.vue'
import RenameDialog from './RenameDialog.vue'
import StudyLayout from './StudyLayout.vue'
import StudyTutor from './StudyTutor.vue'
import { overviewRoute } from './routes'
import { useStudyBoard } from './useStudyBoard'
import { useLearningStore } from './store'
import { useLearningAccess, useLearningOverview } from './learningContext'

/** A learner’s board with its materials, goals and tutor. */
const props = defineProps<{ details: LearningBoard; initialCanvas: LearningCanvas }>()
const overview = useLearningOverview()
const { canAsk } = useLearningAccess()
const i18n = useI18nStore()
const router = useRouter()
const overviews = useLearningStore()
const { busy, message, run } = useRequestTask()
const details = shallowRef(props.details)
const isMistakeBoard = computed(() => overview.value.attempts.some(attempt => attempt.mistakeBoardId === props.details.id))
const goal = ref(props.details.goal)
const goalOpen = ref(false)
const renaming = ref(false)
const deleting = ref(false)
const removing = ref(false)
const connection = studyCanvas('board', props.details.learningId, props.details.id, props.initialCanvas)
const acquireDeck = useSlideDecks()
const {
  editor, tutorOpen, chat, selectionCount, openedKeys, openedSections, openedMaterials, toggleSection, toggleMaterial,
  showSlides, askSlide, askSelection, saveToCanvas, discardDrawing, transcribe, materialError,
} = useStudyBoard(connection, () => overview.value.sections, {
  learningId: overview.value.id,
  anchor: { boardId: props.details.id },
  defaultGoal: () => details.value.goal,
})

watch(goalOpen, open => { if (open) goal.value = details.value.goal })

function saveDetails(changes: { title?: string; goal?: string }, done: () => void) {
  void run(async signal => {
    try {
      const { board: saved } = await learning.saveBoard(props.details.learningId, details.value.id, { ...details.value, ...changes }, signal)
      if (signal.aborted) return
      details.value = { ...details.value, ...saved }
      overviews.saveBoard(overview.value.id, saved)
      done()
    } catch (error) {
      if (!(error instanceof HostedRequestError && error.code === 'details_changed')) throw error
      const { details: current } = await learning.board(props.details.learningId, details.value.id, signal)
      if (signal.aborted) return
      details.value = current
      overviews.saveBoard(overview.value.id, current)
      message.value = 'boardDetailsChanged'
    }
  }, 'boardDetailsError')
}

function remove() {
  removing.value = true
  void run(async signal => {
    editor.value?.finishEditing()
    if (editor.value && !await editor.value.flush()) {
      message.value = 'canvasSaveError'
      return
    }
    await learning.removeBoard(props.details.learningId, details.value.id, signal)
    if (signal.aborted) return
    overviews.removeBoard(overview.value.id, details.value.id)
    await router.push(overviewRoute(overview.value.id))
  }, 'boardDeleteError').finally(() => { removing.value = false })
}

</script>

<template>
  <StudyLayout v-model:tutor="tutorOpen" :can-ask="canAsk">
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
    <template v-if="isMistakeBoard" #toolbar>
      <p class="shrink-0 border-b bg-background px-3 py-1.5 text-xs text-muted-foreground">{{ i18n.t('learningMistakeBoardLegend') }}</p>
    </template>
    <template #board>
      <LearningCanvasEditor ref="editor" :preview="chat.canvasPreview.value" :canvas-key="`board:${details.id}`" :connection="connection" :acquire-deck="acquireDeck" :readonly="removing" :documents="openedKeys.length > 0"
        :slide-sources="overview.sections" :can-ask-about-slides="canAsk" :slide-ask-busy="chat.busy.value" @ask-slide="askSlide"
        learner-board documents-label="canvasShowMaterials" :external-notice="message ?? materialError ?? undefined">
        <template #materials>
          <BoardMaterialsMenu :sections="overview.sections" :materials="overview.materials" :opened="openedKeys"
            :disabled="!editor?.ready" @toggle="toggleSection" @material="toggleMaterial" @slides="showSlides" />
        </template>
        <template #documents>
          <StudyMaterialCards :sections="openedSections" :materials="openedMaterials" @close-section="toggleSection($event, false)"
            @close-material="toggleMaterial($event, false)" />
        </template>
        <template #selection>
          <Button v-if="canAsk" variant="secondary" size="sm" @click="askSelection"><MessageCircleQuestion aria-hidden="true" />{{ i18n.t('canvasAskSelection') }}</Button>
        </template>
      </LearningCanvasEditor>
    </template>
    <template #tutor>
      <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskBoard" closable :selection-count="selectionCount"
        :transcribe="transcribe" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing" @close="tutorOpen = false" />
    </template>
  </StudyLayout>
  <RenameDialog v-model:open="renaming" title="boardRename" label="boardTitle" :value="details.title" :busy="busy" :error="message"
    @save="title => saveDetails({ title }, () => { renaming = false })" />
  <ConfirmAction destructive v-model:open="deleting" :title="i18n.t('boardDeleteTitle', { title: details.title })" :description="i18n.t('boardDeleteDescription')"
    :confirm-label="i18n.t('boardDelete')" :busy="busy" :error="message && i18n.t(message)" @confirm="remove" />
</template>
