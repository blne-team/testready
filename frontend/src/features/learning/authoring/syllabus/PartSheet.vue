<script setup lang="ts">
import { useId } from 'vue'
import { learningLimits, type AuthoredLecture, type AuthoredModule, type LearningWorkspace, type PublishedLearning } from '@testready/shared'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { upsert } from '../../upsert'
import { authoring } from '../api'
import EditSheet from '../lecture/EditSheet.vue'
import { lectureInput } from './syllabus'

/** What the syllabus says of a module, or a lecture's name; the rest of a lecture is on its own page. */
const props = defineProps<{ workspace: LearningWorkspace; kind: 'module' | 'lecture'; id: string }>()
const emit = defineEmits<{ take: [parts: Partial<PublishedLearning>] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const field = useId()
const { learning } = props.workspace
interface Words { title: string; description?: string }
interface Saved { module?: AuthoredModule; lecture?: AuthoredLecture; modules?: AuthoredModule[] }

const kinds = {
  module: {
    title: 'learningEditModule', name: 'learningModuleTitle',
    now: () => props.workspace.modules.find(({ id }) => id === props.id),
    save: ({ title, description = '' }: Words, signal: AbortSignal): Promise<Saved> =>
      authoring.saveModule(props.id, { learningId: learning.id, title: title.trim(), description: description.trim(), revision: kinds.module.now()!.revision }, signal),
  },
  lecture: {
    title: 'learningRenameLecture', name: 'lectureTitleField',
    now: () => props.workspace.lectures.find(({ id }) => id === props.id),
    save: ({ title }: Words, signal: AbortSignal): Promise<Saved> => {
      const lecture = kinds.lecture.now()!
      return authoring.saveLecture(props.id, { ...lectureInput(lecture), learningId: learning.id, title: title.trim(), revision: lecture.revision }, signal)
    },
  },
} as const
const kind = kinds[props.kind]
const words = (item: AuthoredModule | AuthoredLecture | undefined): Words => ({ title: item?.title ?? '', ...item && 'description' in item && { description: item.description } })
function take({ module, lecture, modules = props.workspace.modules }: Saved) {
  emit('take', { modules: module ? upsert(modules, module) : modules, ...lecture && { lectures: upsert(props.workspace.lectures, lecture) } })
}
const part = useEditedPart(() => words(kind.now()), {
  save: (value, _saved, signal) => kind.save(value, signal),
  part: ({ module, lecture }) => words(module ?? lecture),
  current(refusal) {
    const now = refusal.details.current as AuthoredModule | AuthoredLecture | null | undefined
    if (now) take({ [props.kind]: now })
    return now && words(now)
  },
  onSaved(_value, saved) {
    take(saved)
    open.value = false
  },
})
const { draft, busy } = part
</script>

<template>
  <EditSheet v-slot="{ submitted }" v-model:open="open" :title="i18n.t(kind.title)" :part="part" :valid="!!draft.title.trim()">
    <fieldset class="grid min-w-0 gap-5" :disabled="busy">
      <Field :data-invalid="submitted && !draft.title.trim() || undefined">
        <FieldLabel :for="field">{{ i18n.t(kind.name) }}</FieldLabel>
        <Input :id="field" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
        <FieldError v-if="submitted && !draft.title.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <Field v-if="draft.description !== undefined">
        <FieldLabel :for="`${field}-description`">{{ i18n.t('learningDescription') }}</FieldLabel>
        <Textarea :id="`${field}-description`" v-model="draft.description" rows="4" :maxlength="learningLimits.description" v-bind="i18n.content" />
      </Field>
    </fieldset>
  </EditSheet>
</template>
