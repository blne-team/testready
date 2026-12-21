<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { learningLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import SheetContent from '@/ui/SheetContent.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { Spinner } from '@/ui/components/spinner'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { inSyllabusOrder } from '../outline'
import { useAuthoringWorkspace } from './context'
import LearningSourcePicker from './LearningSourcePicker.vue'
import LecturePracticeFields from './LecturePracticeFields.vue'
import type { BankQuestions } from './useBankQuestions'
import type { LectureDetails } from './useLectureWorkspace'

/**
 * A lecture's details: title, module, objectives, whether a staff learning lists it before it is published, references
 * and practice checkpoint. The form edits `draft` in place;
 * the lecture editor saves it and moves the lecture.
 */
const props = defineProps<{
  draft: LectureDetails; moduleId: string; bank: BankQuestions
  dirty: boolean; stale: boolean; busy: boolean; canSave: boolean
  /** Why the last change failed. */
  /** What went wrong with the last request, in the interface language. */
  error?: string
  move: (moduleId: string) => Promise<void>
}>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ save: []; discard: [] }>()
const workspace = useAuthoringWorkspace()
const i18n = useI18nStore()
const { boardWide: wide } = useLayoutBreakpoints()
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
          <WorkspaceNotice v-if="stale" class="mb-4" :text="i18n.t('requestConflict')" tone="error">
            <Button type="button" size="sm" variant="outline" @click="emit('discard')">{{ i18n.t('boardUseSaved') }}</Button>
          </WorkspaceNotice>
          <fieldset class="grid min-w-0 gap-5" :disabled="busy || stale || !canWrite">
            <Field>
              <FieldLabel for="lecture-title">{{ i18n.t('lectureTitleField') }}</FieldLabel>
              <Input id="lecture-title" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
            </Field>
            <Field>
              <FieldLabel for="lecture-module">{{ i18n.t('lectureModule') }}</FieldLabel>
              <NativeSelect id="lecture-module" :model-value="moduleChoice" :disabled="dirty || busy" v-bind="i18n.content"
                @update:model-value="chooseModule">
                <NativeSelectOption v-for="module in inSyllabusOrder(workspace.modules)" :key="module.id" :value="module.id">{{ module.title }}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel for="lecture-objectives">{{ i18n.t('lectureObjectives') }}</FieldLabel>
              <Textarea id="lecture-objectives" v-model="draft.objectives" rows="4" :maxlength="learningLimits.objectives" aria-describedby="lecture-objectives-hint"
                v-bind="i18n.content" />
              <FieldDescription id="lecture-objectives-hint">{{ i18n.t('lectureObjectivesHint') }}</FieldDescription>
            </Field>
            <Field v-if="!workspace.learning.owned" orientation="horizontal">
              <Switch id="lecture-announced" v-model="draft.announced" aria-describedby="lecture-announced-hint" />
              <FieldContent>
                <FieldLabel for="lecture-announced">{{ i18n.t('lectureAnnounce') }}</FieldLabel>
                <FieldDescription id="lecture-announced-hint">{{ i18n.t('lectureAnnounceHint') }}</FieldDescription>
              </FieldContent>
            </Field>
            <LearningSourcePicker v-model="draft.references" :readonly="!canWrite || busy || stale" />
            <LecturePracticeFields v-model="draft.practice" :bank="bank" :editions="workspace.banks"
              :readonly="!canWrite || busy || stale" />
          </fieldset>
          <WorkspaceNotice v-if="error" class="mt-4" :text="error" tone="error" />
        </div>
        <footer v-if="canWrite" class="flex shrink-0 justify-end gap-2 border-t p-4">
          <Button v-if="dirty" type="button" variant="ghost" :disabled="busy" @click="emit('discard')">{{ i18n.t('commonDiscardChanges') }}</Button>
          <Button type="submit" :disabled="busy || !canSave"><Spinner v-if="busy" />{{ i18n.t('learningSave') }}</Button>
        </footer>
      </form>
    </SheetContent>
  </Sheet>
</template>
