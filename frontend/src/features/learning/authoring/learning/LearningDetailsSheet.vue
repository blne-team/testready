<script setup lang="ts">
import { computed, useId } from 'vue'
import { learningLimits, type LearningDraft, type LearningWorkspace, type PublishedLearning } from '@testready/shared'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { authoring } from '../api'
import CitedSections from '../lecture/CitedSections.vue'
import EditSheet from '../lecture/EditSheet.vue'

/** What a learning says of itself, and the sections all of it draws on. */
const props = defineProps<{ workspace: LearningWorkspace }>()
/** `cited` once other sections are named, which only reading the learning again tells the names of. */
const emit = defineEmits<{ take: [parts: Partial<PublishedLearning>]; cited: [] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const id = useId()
const learning = computed(() => props.workspace.learning)
const about = ({ title, description, references }: LearningDraft) => ({ title, description, references })
const part = useEditedPart(() => about(learning.value), {
  save: ({ title, description, references }, _saved, signal) => authoring.saveLearning(learning.value.id, { title: title.trim(), description: description.trim(), references, revision: learning.value.revision }, signal),
  part: ({ learning }) => about(learning),
  current(refusal) {
    const now = refusal.details.current as LearningDraft | null | undefined
    if (now) emit('take', { learning: now })
    return now && about(now)
  },
  onSaved(_value, { learning: saved }) {
    emit('take', { learning: saved })
    emit('cited')
    open.value = false
  },
})
const { draft, busy } = part
const locked = computed(() => !props.workspace.can.edit)
</script>

<template>
  <EditSheet v-slot="{ submitted }" v-model:open="open" :title="i18n.t('learningAbout')" :part="part" :valid="!!draft.title.trim()" :locked="locked">
    <fieldset class="grid min-w-0 gap-5" :disabled="busy || locked">
      <Field :data-invalid="submitted && !draft.title.trim() || undefined">
        <FieldLabel :for="`${id}-title`">{{ i18n.t('itemName') }}</FieldLabel>
        <Input :id="`${id}-title`" v-model="draft.title" :maxlength="learningLimits.title" required v-bind="i18n.content" />
        <FieldError v-if="submitted && !draft.title.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <Field>
        <FieldLabel :for="`${id}-description`">{{ i18n.t('learningDescription') }}</FieldLabel>
        <Textarea :id="`${id}-description`" v-model="draft.description" rows="5" :maxlength="learningLimits.description" v-bind="i18n.content" />
      </Field>
      <CitedSections v-model="draft.references" :workspace="workspace" :readonly="busy || locked" />
    </fieldset>
  </EditSheet>
</template>
