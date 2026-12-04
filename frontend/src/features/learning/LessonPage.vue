<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BookOpen, MessageCircleQuestion } from '@lucide/vue'
import type { LearningCollection, LearningLesson, LessonMediaMoment } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Progress } from '@/ui/components/progress'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'
import { learning } from './api'
import LearningBreadcrumb from './LearningBreadcrumb.vue'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import LessonCard from './LessonCard.vue'
import OutlineTree from './OutlineTree.vue'
import MaterialCard from './MaterialCard.vue'
import StudyLayout from './StudyLayout.vue'
import StudyTutor from './StudyTutor.vue'
import { buildOutline, outlineLessons, spacePath } from './outline'
import { spaceRoute } from './routes'
import type { CanvasConnection } from './useLearningCanvas'
import { useStudyChat } from './useStudyChat'

/**
 * A lesson is a board: the lesson card and any opened materials sit beside the learner's notes and the tutor's drawings.
 * The course outline and the tutor frame the board without covering it.
 */
const props = defineProps<{ lesson: LearningLesson; collection?: LearningCollection; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; completed: [completed: boolean]; changed: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const editor = ref<InstanceType<typeof LearningCanvasEditor>>()
const card = ref<InstanceType<typeof LessonCard>>()
const layout = ref<InstanceType<typeof StudyLayout>>()
const controller = new AbortController()
onUnmounted(() => controller.abort())
const connection: CanvasConnection = {
  load: signal => learning.canvas(props.lesson.id, signal),
  save: (canvas, signal) => learning.saveCanvas(props.lesson.id, canvas, signal),
  changeTutorOutput: (output, action, revision, change, signal) => learning.changeTutorOutput(props.lesson.id, output, action, revision, change, signal),
}

const path = computed(() => props.collection ? spacePath(props.collection, props.lesson.spaceId) : [])
const outline = computed(() => props.collection && path.value[0] ? buildOutline(props.collection, path.value[0].id, props.lesson.locale) : undefined)
const ordered = computed(() => outline.value ? outlineLessons(outline.value) : [])
const next = computed(() => ordered.value[ordered.value.findIndex(item => item.id === props.lesson.id) + 1])
const progress = computed(() => outline.value && `${outline.value.completed}/${outline.value.total}`)
const trail = computed(() => [
  { label: i18n.t('learningTitle'), to: { name: 'learning' } },
  ...path.value.map(space => ({ label: space.title, to: spaceRoute(space.id), lang: space.locale })),
])

const tutorOpen = ref(typeof route.query.chat === 'string')
const outlineSheet = ref(false)
const opened = ref<string[]>([])
const openedMaterials = computed(() => props.lesson.materials.filter(source => opened.value.includes(source.materialId + ':' + source.id)))
const notice = ref<MessageKey>()
const practising = ref(false)
const saving = ref(false)
const selectionCount = computed(() => editor.value?.selectedItems().length ?? 0)
let pendingAttempt: string | undefined

const chat = useStudyChat({
  space: { kind: 'guided', id: props.lesson.spaceId },
  anchor: { lessonId: props.lesson.id },
  async selectedItems() {
    const board = editor.value
    board?.finishEditing()
    return board && await board.flush() ? board.selectedItems().map(item => item.id) : null
  },
  onOpen: id => void router.replace({ query: { ...route.query, chat: id } }),
  onDenied: error => emit('denied', error),
})

watch(() => route.query.chat, id => {
  if (typeof id !== 'string' || id === chat.openId.value) return
  tutorOpen.value = true
  chat.open(id)
}, { immediate: true })
watch(tutorOpen, open => { if (open) chat.loadChats(!chat.openId.value) }, { immediate: true })

function toggleMaterial(key: string, open: boolean) {
  opened.value = open ? [...opened.value, key] : opened.value.filter(entry => entry !== key)
}

function handleError(cause: unknown) {
  if (controller.signal.aborted) return
  if (cause instanceof HostedRequestError) {
    if (cause.status === 401 || cause.status === 403) emit('denied', cause)
    if (cause.code === 'lesson_changed' || cause.status === 404) {
      emit('changed')
      return
    }
  }
  notice.value = 'savedSaveError'
}

/** Starts the practice set linked to the lesson; a retry reuses the attempt ID so it cannot start a second attempt. */
async function practise() {
  if (!props.lesson.practice || practising.value) return
  practising.value = true
  notice.value = undefined
  pendingAttempt ??= crypto.randomUUID()
  try {
    const { attempt } = await learning.startPractice(pendingAttempt, props.lesson.practice, controller.signal)
    if (!controller.signal.aborted) await router.push({ name: 'my-practice', params: { id: attempt.id } })
  } catch (cause) {
    handleError(cause)
  } finally {
    practising.value = false
  }
}

async function complete() {
  if (saving.value) return
  saving.value = true
  notice.value = undefined
  try {
    const completed = !props.lesson.completed
    await learning.progress(props.lesson.id, props.lesson.revision, completed, controller.signal)
    if (!controller.signal.aborted) emit('completed', completed)
  } catch (cause) {
    handleError(cause)
  } finally {
    saving.value = false
  }
}

function askMoment(timeMs: number) {
  if (!props.lesson.media) return
  tutorOpen.value = true
  chat.startNew({ id: props.lesson.media.id, revision: props.lesson.revision, timeMs })
}

function askSelection() {
  editor.value?.finishEditing()
  tutorOpen.value = true
  chat.focus()
}

function seekMoment(target: LessonMediaMoment) {
  const media = props.lesson.media
  if (!card.value || !media || target.id !== media.id || target.revision !== props.lesson.revision ||
      !Number.isSafeInteger(target.timeMs) || target.timeMs < 0 || target.timeMs > media.durationMs) return false
  if (!layout.value?.wide) tutorOpen.value = false
  editor.value?.focusReading()
  card.value.seek(target.timeMs)
  return true
}

watch(card, player => {
  const { media, revision, at } = route.query
  if (typeof media !== 'string' || typeof revision !== 'string' || typeof at !== 'string' || !player) return
  if (!seekMoment({ id: media, revision: Number(revision), timeMs: Number(at) })) notice.value = 'lessonChanged'
}, { flush: 'post' })

const pauseMedia = () => card.value?.pause()
const stopSpeech = () => window.speechSynthesis?.cancel()
const transcribe = (audio: Blob, signal: AbortSignal) => learning.transcribe(props.lesson.id, i18n.locale, audio, signal)
const saveToCanvas = async (output: string, action: 'note' | 'drawing') => !!await editor.value?.keepTutorOutput(output, action)
</script>

<template>
  <StudyLayout ref="layout" v-model:tutor="tutorOpen" v-model:outline-sheet="outlineSheet" :outline-title="outline?.space.title" :outline-progress="progress">
    <template #breadcrumb>
      <LearningBreadcrumb :trail="trail" :current="lesson.title" :current-lang="lesson.locale" />
    </template>
    <template v-if="outline" #outline>
      <div class="grid gap-2 border-b px-4 py-3 max-lg:pe-12">
        <p class="text-sm font-semibold wrap-anywhere" :lang="outline.space.locale" dir="auto">{{ outline.space.title }}</p>
        <Progress :model-value="outline.total ? outline.completed / outline.total * 100 : 0" :aria-label="i18n.t('learningProgress')" />
        <p class="text-xs text-muted-foreground">{{ i18n.t('learningLessonsCount', { done: outline.completed, total: outline.total }) }}</p>
      </div>
      <nav class="min-h-0 flex-1 overflow-y-auto p-2" :aria-label="i18n.t('learningOutline')">
        <OutlineTree :topic="outline" :current-lesson="lesson.id" @navigate="outlineSheet = false" />
      </nav>
    </template>
    <template #board>
      <LearningCanvasEditor ref="editor" :canvas-key="`lesson:${lesson.id}`" :connection="connection" :external-notice="notice" documents
        @denied="emit('denied', $event)">
        <template v-if="lesson.materials.length" #materials>
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger as-child>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="sm" :aria-label="i18n.t('canvasMaterials')">
                    <BookOpen aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('canvasMaterials') }}</span>
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{{ i18n.t('canvasMaterialsHint') }}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="start" class="w-80 max-w-[calc(100vw-2rem)]">
              <DropdownMenuLabel>{{ i18n.t('canvasMaterialsHint') }}</DropdownMenuLabel>
              <DropdownMenuCheckboxItem v-for="source in lesson.materials" :key="source.materialId + ':' + source.id"
                :model-value="opened.includes(source.materialId + ':' + source.id)"
                @update:model-value="open => toggleMaterial(source.materialId + ':' + source.id, open === true)" @select.prevent>
                <span class="grid min-w-0" :lang="source.locale" dir="auto">
                  <span class="wrap-anywhere">{{ source.title }}</span>
                  <span v-if="source.edition || source.locator" class="text-xs text-muted-foreground">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</span>
                </span>
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
        <template #documents>
          <LessonCard ref="card" :lesson="lesson" :next="next" :can-ask="canAsk" :asking="chat.busy.value" :practising="practising" :saving="saving"
            @ask="askMoment" @play="stopSpeech" @practise="practise" @complete="complete" />
          <MaterialCard v-for="source in openedMaterials" :key="source.materialId + ':' + source.id" :title="source.title" :lang="source.locale"
            :details="[source.edition, source.locator].filter(Boolean).join(' · ')" :sections="[{ locator: '', text: source.text }]"
            :source-url="source.sourceUrl" @close="toggleMaterial(source.materialId + ':' + source.id, false)" />
        </template>
        <template #selection>
          <Button v-if="canAsk" variant="secondary" size="sm" @click="askSelection"><MessageCircleQuestion aria-hidden="true" />{{ i18n.t('canvasAskSelection') }}</Button>
        </template>
      </LearningCanvasEditor>
    </template>
    <template #tutor>
      <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskLesson" closable :selection-count="selectionCount"
        :transcribe="transcribe" :save-to-canvas="saveToCanvas" :seek-media="seekMoment" :pause-media="pauseMedia"
        @close="tutorOpen = false" @denied="emit('denied', $event)" />
    </template>
  </StudyLayout>
</template>
