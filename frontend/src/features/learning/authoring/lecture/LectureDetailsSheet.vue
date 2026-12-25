<script setup lang="ts">
import { computed, useId } from 'vue'
import { learningLimits, type AuthoredLecture, type LearningWorkspace, type LectureDraft } from '@testready/shared'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import SwitchField from '@/ui/controls/SwitchField.vue'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { authoring } from '../api'
import CheckpointFields from './CheckpointFields.vue'
import CitedSections from './CitedSections.vue'
import EditSheet from './EditSheet.vue'
import { lectureInput } from '../syllabus/syllabus'

/** What a lecture is besides its lesson: its name, what one can do after it, the sections it draws on, and what it asks at its end. */
const props = defineProps<{ lecture: LectureDraft; workspace: LearningWorkspace }>()
/** `saved` with the lecture as this page saved it, or `overtaken` with what someone else made of it. */
const emit = defineEmits<{ saved: [lecture: AuthoredLecture]; overtaken: [lecture: AuthoredLecture] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const id = useId()
const part = useEditedPart(() => lectureInput(props.lecture), {
  save: ({ title, objectives, ...rest }, _saved, signal) => authoring.saveLecture(props.lecture.id,
    { ...rest, title: title.trim(), objectives: objectives.trim(), learningId: props.lecture.learningId, revision: props.lecture.revision }, signal),
  part: ({ lecture }) => lectureInput(lecture),
  current(refusal) {
    const now = refusal.details.current as AuthoredLecture | null | undefined
    if (now) emit('overtaken', now)
    return now && lectureInput(now)
  },
  onSaved(_value, { lecture }) {
    emit('saved', lecture)
    open.value = false
  },
})
const { draft, busy } = part
const locked = computed(() => !props.workspace.can.edit)
const valid = computed(() => !!draft.value.title.trim() && draft.value.practice?.questionIds.length !== 0)
const announced = computed({ get: () => !!draft.value.announced, set: on => { draft.value.announced = on } })
</script>

<template>
  <EditSheet v-slot="{ submitted }" v-model:open="open" :title="i18n.t('lectureDetails')" :part="part" :valid="valid" :locked="locked">
    <fieldset class="grid min-w-0 gap-6" :disabled="busy || locked">
      <Field :data-invalid="submitted && !draft.title.trim() || undefined">
        <FieldLabel :for="`${id}-title`">{{ i18n.t('lectureTitleField') }}</FieldLabel>
        <Input :id="`${id}-title`" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
        <FieldError v-if="submitted && !draft.title.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <Field>
        <FieldLabel :for="`${id}-objectives`">{{ i18n.t('lectureObjectives') }}</FieldLabel>
        <Textarea :id="`${id}-objectives`" v-model="draft.objectives" rows="5" :maxlength="learningLimits.objectives" :aria-describedby="`${id}-objectives-hint`" v-bind="i18n.content" />
        <FieldDescription :id="`${id}-objectives-hint`">{{ i18n.t('lectureObjectivesHint') }}</FieldDescription>
      </Field>
      <SwitchField v-if="!workspace.learning.owned && lecture.publishedRevision === null" v-model="announced" :label="i18n.t('lectureAnnounce')" :hint="i18n.t('lectureAnnounceHint')" :disabled="busy || locked" />
      <CitedSections v-model="draft.references" :workspace="workspace" :readonly="busy || locked" />
      <CheckpointFields v-model="draft.practice" :workspace="workspace" :readonly="busy || locked" :submitted="submitted" />
    </fieldset>
  </EditSheet>
</template>
