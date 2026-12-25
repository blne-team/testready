<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { learningLimits, type LearningWorkspace, type PublishedLearning, type TutorGuideDraft } from '@testready/shared'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useI18nStore } from '@/i18n/store'
import FilePicker from '@/ui/controls/FilePicker.vue'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { authoring } from '../api'
import EditSheet from '../lecture/EditSheet.vue'

/** How the tutor is to teach a learning, written here or read from a file. */
const props = defineProps<{ workspace: LearningWorkspace }>()
const emit = defineEmits<{ take: [parts: Partial<PublishedLearning>] }>()
const open = defineModel<boolean>('open', { required: true })
const i18n = useI18nStore()
const id = useId()
const guide = computed(() => props.workspace.guide)
const words = (guide: TutorGuideDraft | null) => ({ instructions: guide?.instructions ?? '' })
const part = useEditedPart(() => words(guide.value), {
  save: ({ instructions }, _saved, signal) => authoring.saveGuide(props.workspace.learning.id, { instructions: instructions.trim(), revision: guide.value?.revision ?? null }, signal),
  part: ({ guide }) => words(guide),
  current(refusal) {
    const now = refusal.details.current as TutorGuideDraft | null | undefined
    if (now) emit('take', { guide: now })
    return now && words(now)
  },
  onSaved(_value, { guide: saved }) {
    emit('take', { guide: saved })
    open.value = false
  },
})
const { draft, busy } = part
const locked = computed(() => !props.workspace.can.edit)

/** The most bytes a character takes in a UTF-8 file: one larger than the guide's characters can take is not read. */
const utf8BytesPerChar = 3
const refused = ref(false)
async function read(file: File) {
  const text = file.size > learningLimits.guide * utf8BytesPerChar ? '' : await file.text().then(words => words.trim(), () => '')
  refused.value = !text || text.length > learningLimits.guide
  if (!refused.value) draft.value.instructions = text
}
</script>

<template>
  <EditSheet v-slot="{ submitted }" v-model:open="open" :title="i18n.t('tutorGuide')" :description="i18n.t('tutorGuideHelp')" :part="part" :valid="!!draft.instructions.trim()" :locked="locked">
    <fieldset class="grid min-w-0 gap-4" :disabled="busy || locked">
      <Field :data-invalid="submitted && !draft.instructions.trim() || undefined">
        <FieldLabel :for="id">{{ i18n.t('tutorGuideInstructions') }}</FieldLabel>
        <Textarea :id="id" v-model="draft.instructions" rows="12" class="max-h-[60svh]" dir="auto" :maxlength="learningLimits.guide" :aria-describedby="`${id}-count`" />
        <FieldError v-if="submitted && !draft.instructions.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
        <FieldDescription :id="`${id}-count`" class="tabular-nums">{{ i18n.t('contentCount', { used: i18n.n(draft.instructions.length), limit: i18n.n(learningLimits.guide) }) }}</FieldDescription>
      </Field>
      <FilePicker v-if="!locked" accept=".md,.txt,text/markdown,text/plain" size="sm" class="justify-self-start pointer-coarse:h-11" :label="i18n.t('tutorGuideImport')" :disabled="busy" @select="read" />
      <p v-if="refused" role="alert" class="text-sm text-destructive">{{ i18n.t('tutorGuideImportError', { characters: i18n.t('tutorGuideImportCharacters', { n: i18n.n(learningLimits.guide) }, learningLimits.guide) }) }}</p>
    </fieldset>
  </EditSheet>
</template>
