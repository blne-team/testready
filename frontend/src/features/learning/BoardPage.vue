<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BookOpen, Ellipsis, MessageCircleQuestion, Pencil, Plus, Target, Trash2 } from '@lucide/vue'
import { personalLearningLimits, type LearningCanvas, type LearningCollection, type PersonalSource, type PersonalSpace } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@/ui/components/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/components/popover'
import { Textarea } from '@/ui/components/textarea'
import { personalLearning, type PersonalCanvasDetails } from './api'
import AddMaterialDialog from './AddMaterialDialog.vue'
import ConfirmDelete from './ConfirmDelete.vue'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import MaterialCard from './MaterialCard.vue'
import RenameDialog from './RenameDialog.vue'
import StudyLayout from './StudyLayout.vue'
import StudyTutor from './StudyTutor.vue'
import { notebookRoute } from './routes'
import type { CanvasConnection } from './useLearningCanvas'
import { useStudyChat } from './useStudyChat'

/** A notebook board: the learner's notes and opened materials on one board, with the same tools and tutor as a lesson. */
const props = defineProps<{
  details: PersonalCanvasDetails; initialCanvas: LearningCanvas; space: PersonalSpace; catalog: LearningCollection[]
  canAsk: boolean; reload: (signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; renamed: [id: string, title: string] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const { busy, message, run } = useRequestTask(error => emit('denied', error))
const editor = ref<InstanceType<typeof LearningCanvasEditor>>()
const details = shallowRef(props.details)
const goal = ref(props.details.goal)
const goalOpen = ref(false)
const renaming = ref(false)
const deleting = ref(false)
const adding = ref(false)
const tutorOpen = ref(typeof route.query.chat === 'string')
const opened = shallowRef<PersonalSource[]>([])
const loadingMaterial = ref<string>()
const selectionCount = computed(() => editor.value?.selectedItems().length ?? 0)
const connection: CanvasConnection = {
  initial: props.initialCanvas,
  load: signal => personalLearning.canvas(props.details.id, signal),
  save: (canvas, signal) => personalLearning.saveCanvas(props.details.id, canvas, signal),
  changeTutorOutput: (output, action, revision, change, signal) => personalLearning.changeTutorOutput(props.details.id, output, action, revision, change, signal),
}
const trail = computed(() => [
  { label: i18n.t('learningTitle'), to: { name: 'learning' } },
  { label: props.space.title, to: notebookRoute(props.space.id) },
])

const chat = useStudyChat({
  space: { kind: 'personal', id: props.space.id },
  anchor: { canvasId: props.details.id },
  defaultGoal: () => details.value.goal,
  boardSelection: async attachImage => await editor.value?.tutorSelection(attachImage) ?? null,
  onOpen: id => void router.replace({ query: { ...route.query, chat: id } }),
  onDenied: error => emit('denied', error),
})

watch(() => route.query.chat, id => {
  if (typeof id !== 'string' || id === chat.openId.value) return
  tutorOpen.value = true
  chat.open(id)
}, { immediate: true })
watch(tutorOpen, open => { if (open) void chat.loadChats(!chat.openId.value) }, { immediate: true })
watch(goalOpen, open => { if (open) goal.value = details.value.goal })

function saveDetails(changes: { title?: string; goal?: string }, done: () => void) {
  void run(async signal => {
    try {
      const { details: saved } = await personalLearning.saveDetails(details.value.id, { ...details.value, ...changes }, signal)
      if (signal.aborted) return
      details.value = { ...details.value, ...saved }
      if (changes.title) emit('renamed', saved.id, saved.title)
      done()
    } catch (error) {
      if (!(error instanceof HostedRequestError && error.code === 'details_changed')) throw error
      details.value = (await personalLearning.canvas(details.value.id, signal)).details
      message.value = 'personalDetailsChanged'
    }
  }, undefined, 'personalDetailsError')
}

function remove() {
  void run(async signal => {
    await personalLearning.removeCanvas(details.value.id, signal)
    if (!signal.aborted) await router.push(notebookRoute(props.space.id))
  }, undefined, 'notebookBoardDeleteError')
}

function toggleMaterial(id: string, open: boolean) {
  if (!open) {
    opened.value = opened.value.filter(source => source.id !== id)
    return
  }
  loadingMaterial.value = id
  void run(async signal => {
    const { source } = await personalLearning.source(props.space.id, id, signal)
    if (signal.aborted) return
    opened.value = [...opened.value.filter(entry => entry.id !== id), source]
  }, undefined, 'personalSourceError').finally(() => { loadingMaterial.value = undefined })
}

function askSelection() {
  editor.value?.finishEditing()
  tutorOpen.value = true
  chat.focus()
}

function refresh() {
  void run(signal => props.reload(signal), undefined, 'savedLoadError')
}

async function saveToCanvas(output: string, action: 'note' | 'drawing') {
  const kept = !!await editor.value?.keepTutorOutput(output, action)
  if (kept && action === 'drawing') chat.dismissCanvas(output)
  return kept
}
async function discardDrawing(output: string) {
  const discarded = !!await editor.value?.discardTutorDrawing(output)
  if (discarded) chat.dismissCanvas(output, true)
  return discarded
}

const transcribe = (audio: Blob, signal: AbortSignal) => personalLearning.transcribe(details.value.id, i18n.locale, audio, signal)
</script>

<template>
  <StudyLayout v-model:tutor="tutorOpen" :can-ask="canAsk" navigation="notebook">
    <template #breadcrumb>
      <LearningBreadcrumb :trail="trail" :current="details.title" />
    </template>
    <template #actions>
      <Popover v-model:open="goalOpen">
        <PopoverTrigger as-child>
          <Button variant="ghost" size="sm" :aria-label="i18n.t('personalStudyGoal')">
            <Target aria-hidden="true" /><span class="max-w-48 truncate max-md:sr-only">{{ details.goal || i18n.t('personalAddGoal') }}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" class="w-80 max-w-[calc(100vw-2rem)]">
          <form class="grid gap-3" @submit.prevent="saveDetails({ goal: goal.trim() }, () => { goalOpen = false })">
            <Field>
              <FieldLabel for="board-goal">{{ i18n.t('personalStudyGoal') }}</FieldLabel>
              <Textarea id="board-goal" v-model="goal" rows="3" dir="auto" :maxlength="personalLearningLimits.goal" :disabled="busy" />
            </Field>
            <p class="text-xs text-muted-foreground">{{ i18n.t('boardGoalHint') }}</p>
            <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
            <Button type="submit" size="sm" class="justify-self-end" :disabled="busy">{{ i18n.t('personalSaveDetails') }}</Button>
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
    <template #board>
      <LearningCanvasEditor ref="editor" :preview="chat.canvasPreview.value" :canvas-key="`personal:${details.id}`" :connection="connection" :documents="opened.length > 0"
        documents-label="canvasShowMaterials" :external-notice="message ?? undefined" @denied="emit('denied', $event)">
        <template #materials>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="i18n.t('canvasMaterials')">
                <BookOpen aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('canvasMaterials') }}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" class="w-80 max-w-[calc(100vw-2rem)]">
              <DropdownMenuLabel>{{ i18n.t('canvasMaterialsHint') }}</DropdownMenuLabel>
              <DropdownMenuItem v-if="!space.sources.length" disabled>{{ i18n.t('personalSourcesEmpty') }}</DropdownMenuItem>
              <DropdownMenuCheckboxItem v-for="source in space.sources" :key="source.id" :disabled="loadingMaterial === source.id"
                :model-value="opened.some(entry => entry.id === source.id)" @update:model-value="open => toggleMaterial(source.id, open === true)" @select.prevent>
                <span class="wrap-anywhere" dir="auto">{{ source.title }}</span>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem @select="adding = true"><Plus aria-hidden="true" />{{ i18n.t('notebookAddMaterial') }}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
        <template #documents>
          <MaterialCard v-for="source in opened" :key="source.id" :title="source.title" :sections="source.sections" @close="toggleMaterial(source.id, false)" />
        </template>
        <template #selection>
          <Button v-if="canAsk" variant="secondary" size="sm" @click="askSelection"><MessageCircleQuestion aria-hidden="true" />{{ i18n.t('canvasAskSelection') }}</Button>
        </template>
      </LearningCanvasEditor>
    </template>
    <template #tutor>
      <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskBoard" closable :selection-count="selectionCount"
        :transcribe="transcribe" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing" @close="tutorOpen = false" @denied="emit('denied', $event)" />
    </template>
  </StudyLayout>
  <RenameDialog v-model:open="renaming" title="boardRename" label="personalCanvasTitle" :value="details.title" :busy="busy" :error="message"
    @save="title => saveDetails({ title }, () => { renaming = false })" />
  <ConfirmDelete v-model:open="deleting" :title="i18n.t('boardDeleteTitle', { title: details.title })" :description="i18n.t('boardDeleteDescription')"
    :action="i18n.t('boardDelete')" @confirm="remove" />
  <AddMaterialDialog v-model:open="adding" :space="space" :catalog="catalog" @added="refresh" @denied="emit('denied', $event)" />
</template>
