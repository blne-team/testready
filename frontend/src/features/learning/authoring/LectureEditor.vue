<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { studyBreakpoints } from '../breakpoints'
import { SlidersHorizontal, Sparkles } from '@lucide/vue'
import { canvasLimits, lectureDraftLimits, learningLimits, type LectureDraft, type QuizQuestionRef } from '@testready/shared'
import SidebarToggle from '@/app/SidebarToggle.vue'
import { useHostedSession } from '@/app/session'
import { Separator } from '@/ui/components/separator'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import LearningBreadcrumb from '../LearningBreadcrumb.vue'
import LearningCanvasEditor from '../LearningCanvasEditor.vue'
import CanvasItemProperties from './CanvasItemProperties.vue'
import { useAuthoringTrail, useAuthoringWorkspace } from './context'
import { inSyllabusOrder } from '../outline'
import { syllabusOrder, updateSyllabusLecture } from './syllabus'
import LectureLinkFields from './LectureLinkFields.vue'
import LectureMediaFields from './LectureMediaFields.vue'
import LectureQuizPicker from './LectureQuizPicker.vue'
import LecturePracticeFields from './LecturePracticeFields.vue'
import LearningSourcePicker from './LearningSourcePicker.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import { useLectureWorkspace } from './useLectureWorkspace'

const props = defineProps<{ lecture: LectureDraft }>()
const workspace = useAuthoringWorkspace()
const session = useHostedSession()
const i18n = useI18nStore()
const { busy, message, successMessage, run } = useRequestTask()
const outcome = computed(() => message.value ?? successMessage.value)
const author = useLectureWorkspace(props.lecture, (lecture, modules) => {
  workspace.value = updateSyllabusLecture(workspace.value, lecture, modules)
})
const { draft, captions, cues, dirty, stale, revision, publishedRevision, recording } = author
const { editorTrail: trail } = useAuthoringTrail(workspace)
const canWrite = computed(() => workspace.value.can.edit)
const canDraft = computed(() => workspace.value.can.plan && !!session.account?.tutorModel)
const detailsOpen = ref(false)
const drafting = ref(false)
const pickingQuiz = ref(false)
const pickingSlides = ref(false)
const slideMaterials = computed(() => workspace.value.materials.filter(material => material.document))
const slideMaterialId = ref('')
const materialTitle = (id: string, revision: number) => slideMaterials.value.find(material => material.id === id && material.revision === revision)?.title
const slideMaterial = computed(() => slideMaterials.value.find(material => material.id === slideMaterialId.value))
const slidePage = ref<number>(1)
const validSlide = computed(() => Number.isInteger(slidePage.value) && slidePage.value >= 1 &&
  slidePage.value <= (slideMaterial.value?.document?.pages ?? 0))

function pickSlides() {
  slideMaterialId.value = slideMaterials.value[0]?.id ?? ''
  slidePage.value = 1
  pickingSlides.value = true
}

function addSlides() {
  const material = slideMaterial.value
  if (!material || !validSlide.value) return
  if (editor.value?.showSlides({ materialId: material.id, revision: material.revision, page: slidePage.value }, material.title)) pickingSlides.value = false
}
const instructions = ref('')
const wide = useMediaQuery(studyBreakpoints.boardWide)
const editor = ref<InstanceType<typeof LearningCanvasEditor>>()
const currentQuiz = computed(() => {
  const item = editor.value?.edit
  return item?.question ? { question: item.question, stem: item.text } : undefined
})
const hasCanvas = computed(() => !!editor.value?.items.length)
const mediaBusy = ref(false)
const locked = computed(() => busy.value || mediaBusy.value)
const canSave = computed(() => canWrite.value && dirty.value && !stale.value && draft.value.title.trim() && cues.value !== null)
const moduleId = computed(() => workspace.value.lectures.find(lecture => lecture.id === props.lecture.id)!.moduleId)
function moveToModule(targetId: string) {
  if (targetId === moduleId.value || locked.value || dirty.value) return
  return run(async signal => {
    if (!await flushCanvas()) return
    const order = syllabusOrder(workspace.value)
    const source = order.modules.find(module => module.id === moduleId.value)!
    const target = order.modules.find(module => module.id === targetId)!
    const index = source.lectures.findIndex(lecture => lecture.id === props.lecture.id)
    const [moving] = source.lectures.splice(index, 1)
    target.lectures.push(moving!)
    const result = await updateCanvasAfter(() => author.move(order, signal))
    if (!signal.aborted) workspace.value = { ...workspace.value, ...result }
  }, undefined, 'learningOrderError')
}

async function flushCanvas() {
  editor.value?.finishEditing()
  if (editor.value && !await editor.value.flush()) {
    message.value = editor.value.error ?? 'canvasSaveError'
    return false
  }
  return true
}

function save() {
  if (!canSave.value || cues.value === null) return
  const { title, objectives, references, links, media, practice } = draft.value
  const input = { title: title.trim(), objectives: objectives.trim(), references,
    links: links.map(link => ({ title: link.title.trim(), url: link.url.trim() })), ...(media && JSON.stringify(cues.value) !== JSON.stringify(media.cues) ? { media: { ...media, cues: cues.value } } : {}), practice }
  return run(async signal => {
    if (await flushCanvas()) {
      await updateCanvasAfter(() => author.saveDetails(input, signal))
      successMessage.value = 'managerSaved'
    }
  })
}

function status(action: 'publish' | 'withdraw', done?: () => void) {
  if (dirty.value || locked.value) return
  return run(async signal => {
    if (await flushCanvas()) {
      await updateCanvasAfter(() => author.status(action, signal))
      successMessage.value = 'managerSaved'
      if (!signal.aborted) done?.()
    }
  })
}

function chooseQuiz(question: QuizQuestionRef, stem: string) {
  const canvas = editor.value
  if (!canvas?.ready) return
  const fields = { question, text: stem.slice(0, canvasLimits.text) }
  if (canvas.edit?.kind === 'quiz') canvas.update(canvas.edit.id, fields)
  else if (!canvas.add('quiz', fields.text, { question })) return
  pickingQuiz.value = false
}

function draftLecture() {
  if (!canDraft.value || locked.value || dirty.value) return
  return run(async signal => {
    if (!await flushCanvas()) return
    const { canvas, unknown } = await author.draftCanvas(instructions.value.trim(), signal).catch(async error => {
      await editor.value?.updateSaved(author.currentCanvas())
      throw error
    })
    if (!signal.aborted) {
      editor.value?.adoptSaved(canvas)
      drafting.value = false
      successMessage.value = unknown.length ? 'lectureDraftReview' : 'lectureDraftReady'
    }
  }, undefined, 'lectureDraftError')
}

async function updateCanvasAfter<T>(mutation: () => Promise<T>) {
  try {
    return await mutation()
  } finally {
    await editor.value?.updateSaved(author.currentCanvas())
  }
}

function removeMedia() {
  if (locked.value || dirty.value || stale.value || !draft.value.media) return
  void run(async signal => {
    if (!await flushCanvas()) return
    await updateCanvasAfter(() => author.removeMedia(signal))
    successMessage.value = 'managerSaved'
  }, undefined, 'lectureMediaRemoveError')
}

async function uploadMedia(file: File, duration: number, signal: AbortSignal) {
  if (locked.value || dirty.value) return
  mediaBusy.value = true
  try {
    if (await flushCanvas()) return await updateCanvasAfter(() => author.upload(file, duration, signal))
  } finally {
    mediaBusy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <DiscardChangesGuard :dirty="dirty" />
    <header class="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-background px-4">
      <div class="flex h-12 min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
        <SidebarToggle class="-ms-1" />
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4" />
        <div class="min-w-0 flex-1"><LearningBreadcrumb :trail="trail" :current="draft.title" :current-lang="i18n.contentLocale" /></div>
      </div>
      <div class="flex flex-wrap items-center gap-2 py-1 max-sm:w-full max-sm:border-t">
        <PublicationActions :revision="revision" :published-revision="publishedRevision" :can-publish="workspace.can.publish"
          :busy="locked" :publish-disabled="dirty" :withdraw-disabled="dirty" :publish-blocker="draft.media && !draft.media.cues.length ? 'lecturePublishNeedsTranscript' : undefined" :error="message && i18n.t(message)" @status="status" />
        <Button v-if="canDraft" variant="outline" size="sm" :disabled="locked || dirty" @click="message = null; successMessage = null; drafting = true">
          <Sparkles aria-hidden="true" />{{ i18n.t('lectureDraftWithAi') }}
        </Button>
        <Button variant="outline" size="sm" :aria-expanded="detailsOpen" @click="detailsOpen = true">
          <SlidersHorizontal aria-hidden="true" />{{ i18n.t('learningDetails') }}
        </Button>
      </div>
    </header>
    <WorkspaceNotice v-if="outcome && !detailsOpen && !drafting" :text="i18n.t(outcome)" :tone="message ? 'error' : 'info'" />
    <LearningCanvasEditor ref="editor" :canvas-key="`author:${lecture.id}`" :connection="author.connection" :recording="recording ?? undefined"
      :readonly="!canWrite || locked" :material-title="materialTitle" authoring @pick-quiz="pickingQuiz = true" @pick-slides="pickSlides">
      <template #properties="{ item, update }">
        <CanvasItemProperties :item="item" @change="update" @pick-quiz="pickingQuiz = true" />
      </template>
    </LearningCanvasEditor>
    <LectureQuizPicker v-model:open="pickingQuiz" :learning-id="lecture.learningId" :banks="workspace.banks" :current="currentQuiz" @select="chooseQuiz" />
    <Dialog v-model:open="pickingSlides">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ i18n.t('canvasShowSlides') }}</DialogTitle>
          <DialogDescription>{{ i18n.t(slideMaterials.length ? 'lectureSlidesPick' : 'lectureSlidesEmpty') }}</DialogDescription>
        </DialogHeader>
        <form v-if="slideMaterials.length" class="grid gap-4" @submit.prevent="addSlides">
          <Field>
            <FieldLabel for="lecture-slides-material">{{ i18n.t('lectureChooseMaterial') }}</FieldLabel>
            <NativeSelect id="lecture-slides-material" v-model="slideMaterialId" @change="slidePage = 1" v-bind="i18n.content">
              <NativeSelectOption v-for="material in slideMaterials" :key="material.id" :value="material.id">{{ material.title }}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel for="lecture-slides-page">{{ i18n.t('lectureSlidesOpeningPage') }}</FieldLabel>
            <Input id="lecture-slides-page" v-model.number="slidePage" type="number" required min="1" :max="slideMaterial?.document?.pages" />
          </Field>
          <DialogFooter><Button type="submit" :disabled="!validSlide">{{ i18n.t('canvasShowSlides') }}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <Dialog :open="drafting" @update:open="open => { if (!busy) drafting = open }">
      <DialogContent @escape-key-down="event => { if (busy) event.preventDefault() }" @interact-outside="event => { if (busy) event.preventDefault() }">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('lectureDraftWithAi') }}</DialogTitle>
          <DialogDescription>{{ i18n.t(hasCanvas ? 'lectureDraftReplace' : 'lectureDraftDescription') }}</DialogDescription>
        </DialogHeader>
        <form class="grid gap-4" @submit.prevent="draftLecture">
          <Field>
            <FieldLabel for="lecture-draft-instructions">{{ i18n.t('lectureDraftInstructions') }}</FieldLabel>
            <Textarea id="lecture-draft-instructions" v-model="instructions" :disabled="busy" :maxlength="lectureDraftLimits.instructionsChars" rows="4" v-bind="i18n.content" />
          </Field>
          <p v-if="busy" class="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />{{ i18n.t('lectureDraftRunning') }}</p>
          <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
          <DialogFooter>
            <Button type="button" variant="outline" :disabled="busy" @click="drafting = false">{{ i18n.t('lectureDraftCancel') }}</Button>
            <Button type="submit" :disabled="busy">{{ i18n.t(hasCanvas ? 'lectureDraftReplaceAction' : 'lectureDraftWithAi') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <Sheet v-model:open="detailsOpen">
      <SheetContent :side="wide ? 'right' : 'bottom'" class="gap-0 p-0" :class="wide ? 'w-full sm:max-w-xl' : 'h-[90dvh] rounded-t-xl'">
        <SheetHeader class="border-b pe-12">
          <SheetTitle>{{ i18n.t('lectureDetails') }}</SheetTitle>
          <SheetDescription class="sr-only">{{ draft.title }}</SheetDescription>
        </SheetHeader>
        <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
          <div class="min-h-0 flex-1 overflow-y-auto p-4">
            <WorkspaceNotice v-if="stale" class="mb-4" :text="i18n.t('managerConflict')" tone="error">
              <Button type="button" size="sm" variant="outline" @click="author.discardDetails()">{{ i18n.t('canvasUseSaved') }}</Button>
            </WorkspaceNotice>
            <fieldset class="grid min-w-0 gap-5" :disabled="locked || stale || !canWrite">
              <Field>
                <FieldLabel for="lecture-title">{{ i18n.t('lectureTitleField') }}</FieldLabel>
                <Input id="lecture-title" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
              </Field>
              <Field>
                <FieldLabel for="lecture-module">{{ i18n.t('lectureModule') }}</FieldLabel>
                <NativeSelect id="lecture-module" :model-value="moduleId" :disabled="dirty || locked" v-bind="i18n.content"
                  @update:model-value="moveToModule(String($event))">
                  <NativeSelectOption v-for="module in inSyllabusOrder(workspace.modules)" :key="module.id" :value="module.id">{{ module.title }}</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel for="lecture-objectives">{{ i18n.t('lectureObjectives') }}</FieldLabel>
                <Textarea id="lecture-objectives" v-model="draft.objectives" rows="4" :maxlength="learningLimits.objectives" v-bind="i18n.content" />
              </Field>
              <LearningSourcePicker v-model="draft.references" :materials="workspace.materials" :readonly="!canWrite || locked || stale" />
              <LectureLinkFields v-model="draft.links" :readonly="!canWrite || locked || stale" />
              <LecturePracticeFields v-model="draft.practice" :learning-id="lecture.learningId" :editions="workspace.banks" :readonly="!canWrite || locked || stale" />
              <LectureMediaFields v-if="!workspace.learning.owned" v-model:captions="captions" :lecture-id="lecture.id" :title="draft.title" :revision="revision"
                :media="draft.media" :locked="dirty || locked" :captions-invalid="cues === null" :readonly="!canWrite || stale" :upload-media="uploadMedia" @remove="removeMedia" />
            </fieldset>
            <WorkspaceNotice v-if="outcome" class="mt-4" :text="i18n.t(outcome)" :tone="message ? 'error' : 'info'" />
          </div>
          <footer v-if="canWrite" class="flex shrink-0 justify-end gap-2 border-t p-4">
            <Button v-if="dirty" type="button" variant="ghost" :disabled="locked" @click="author.discardDetails()">{{ i18n.t('contentDiscard') }}</Button>
            <Button type="submit" :disabled="locked || !canSave"><Spinner v-if="busy" />{{ i18n.t('learningSave') }}</Button>
          </footer>
        </form>
      </SheetContent>
    </Sheet>
  </div>
</template>
