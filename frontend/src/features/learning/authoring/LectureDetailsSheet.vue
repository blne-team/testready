<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { learningLimits, type LectureRecording, type QuizQuestionRef } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import { studyBreakpoints } from '../breakpoints'
import { inSyllabusOrder } from '../outline'
import { useAuthoringWorkspace } from './context'
import LearningSourcePicker from './LearningSourcePicker.vue'
import LectureLinkFields from './LectureLinkFields.vue'
import LectureMediaFields from './LectureMediaFields.vue'
import LecturePracticeFields from './LecturePracticeFields.vue'
import type { BankQuestions } from './useBankQuestions'
import type { LectureDetails } from './useLectureWorkspace'

/**
 * A lecture's details: title, module, objectives, references, links, practice checkpoint and recording. The form edits
 * `draft` in place; the lecture editor saves it, moves the lecture and uploads or removes its recording.
 */
const props = defineProps<{
  lectureId: string; draft: LectureDetails; revision: number | null; moduleId: string; quizzes: readonly QuizQuestionRef[]; bank: BankQuestions
  dirty: boolean; stale: boolean; locked: boolean; busy: boolean; canSave: boolean; captionsInvalid: boolean
  notice?: { text: MessageKey; tone: 'error' | 'info' }
  move: (moduleId: string) => Promise<void>
  uploadMedia: (file: File, duration: number, signal: AbortSignal) => Promise<LectureRecording | undefined>
}>()
const open = defineModel<boolean>('open', { required: true })
const captions = defineModel<string>('captions', { required: true })
const emit = defineEmits<{ save: []; discard: []; removeMedia: [] }>()
const workspace = useAuthoringWorkspace()
const i18n = useI18nStore()
const wide = useMediaQuery(studyBreakpoints.boardWide)
const canWrite = computed(() => workspace.value.can.edit)
const moduleChoice = ref(props.moduleId)
watch(() => props.moduleId, id => { moduleChoice.value = id })

async function chooseModule(value: unknown) {
  moduleChoice.value = String(value)
  await props.move(moduleChoice.value)
  await nextTick()
  // A move that did not happen leaves the select on the lecture's module.
  moduleChoice.value = props.moduleId
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent :side="wide ? 'right' : 'bottom'" class="gap-0 p-0" :class="wide ? 'w-full sm:max-w-xl' : 'h-[90dvh] rounded-t-xl'">
      <SheetHeader class="border-b pe-12">
        <SheetTitle>{{ i18n.t('lectureDetails') }}</SheetTitle>
        <SheetDescription class="sr-only">{{ draft.title }}</SheetDescription>
      </SheetHeader>
      <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="emit('save')">
        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          <WorkspaceNotice v-if="stale" class="mb-4" :text="i18n.t('managerConflict')" tone="error">
            <Button type="button" size="sm" variant="outline" @click="emit('discard')">{{ i18n.t('canvasUseSaved') }}</Button>
          </WorkspaceNotice>
          <fieldset class="grid min-w-0 gap-5" :disabled="locked || stale || !canWrite">
            <Field>
              <FieldLabel for="lecture-title">{{ i18n.t('lectureTitleField') }}</FieldLabel>
              <Input id="lecture-title" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
            </Field>
            <Field>
              <FieldLabel for="lecture-module">{{ i18n.t('lectureModule') }}</FieldLabel>
              <NativeSelect id="lecture-module" :model-value="moduleChoice" :disabled="dirty || locked" v-bind="i18n.content"
                @update:model-value="chooseModule">
                <NativeSelectOption v-for="module in inSyllabusOrder(workspace.modules)" :key="module.id" :value="module.id">{{ module.title }}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel for="lecture-objectives">{{ i18n.t('lectureObjectives') }}</FieldLabel>
              <Textarea id="lecture-objectives" v-model="draft.objectives" rows="4" :maxlength="learningLimits.objectives" v-bind="i18n.content" />
            </Field>
            <LearningSourcePicker v-model="draft.references" :materials="workspace.materials" :readonly="!canWrite || locked || stale" />
            <LectureLinkFields v-model="draft.links" :readonly="!canWrite || locked || stale" />
            <LecturePracticeFields v-model="draft.practice" :bank="bank" :editions="workspace.banks" :quizzes="quizzes"
              :readonly="!canWrite || locked || stale" />
            <LectureMediaFields v-if="!workspace.learning.owned" v-model:captions="captions" :lecture-id="lectureId" :title="draft.title" :revision="revision"
              :media="draft.media" :locked="dirty || locked" :captions-invalid="captionsInvalid" :readonly="!canWrite || stale" :upload-media="uploadMedia"
              @remove="emit('removeMedia')" />
          </fieldset>
          <WorkspaceNotice v-if="notice" class="mt-4" :text="i18n.t(notice.text)" :tone="notice.tone" />
        </div>
        <footer v-if="canWrite" class="flex shrink-0 justify-end gap-2 border-t p-4">
          <Button v-if="dirty" type="button" variant="ghost" :disabled="locked" @click="emit('discard')">{{ i18n.t('contentDiscard') }}</Button>
          <Button type="submit" :disabled="locked || !canSave"><Spinner v-if="busy" />{{ i18n.t('learningSave') }}</Button>
        </footer>
      </form>
    </SheetContent>
  </Sheet>
</template>
