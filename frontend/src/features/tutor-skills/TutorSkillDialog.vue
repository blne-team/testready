<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { newId, tutorSkillLimits, type TutorSkill } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import TutorTrial from '@/tutor/TutorTrial.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import FilePicker from '@/ui/FilePicker.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from '@/ui/components/field'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
import { tutorSkillsApi } from './api'

/** Creates or changes a tutor skill, and tries the draft on a sample question before saving it. */
const props = defineProps<{ skill: TutorSkill | null }>()
const emit = defineEmits<{ close: []; saved: [skills: TutorSkill[]]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
/** The skill as saved, or the outline of a new one; a reloaded skill replaces the draft. */
const { draft, dirty, reset } = useDraft(() => ({
  markdown: props.skill?.markdown ?? '---\nname: \ndescription: \n---\n\n',
  enabled: props.skill?.enabled ?? true,
}))
watch(() => props.skill, reset)
const fileError = ref(false)
const submitted = ref(false)
const saving = useRequestTask()
const busy = saving.busy
/** The draft to try: the skill as edited, once it has any text. */
const trial = computed(() => draft.value.markdown.trim() ? { skill: draft.value.markdown } : null)
async function importFile(file: File) {
  fileError.value = false
  try {
    const contents = await file.text()
    if (!contents.trim() || contents.length > tutorSkillLimits.markdown) throw new Error()
    draft.value.markdown = contents
  } catch {
    fileError.value = true
  }
}

function save() {
  submitted.value = true
  if (!draft.value.markdown.trim()) return
  const { markdown, enabled } = draft.value
  void saving.run(async signal => {
    const result = await tutorSkillsApi.save(props.skill?.id ?? newId(), { markdown, enabled, revision: props.skill?.revision ?? null }, signal)
    if (!signal.aborted) emit('saved', result.skills)
  }, 'tutorSkillSaveError')
}
</script>

<template>
  <Dialog :open="true" @update:open="open => { if (!open && !busy) emit('close') }">
    <DialogScrollContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{{ i18n.t(skill ? 'tutorSkillEditTitle' : 'tutorSkillNewTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('tutorSkillInstructionsHint') }}</DialogDescription>
      </DialogHeader>
      <DiscardChangesGuard :dirty="dirty" />
      <form :id="`${id}-form`" class="grid gap-6" :aria-busy="saving.busy.value" novalidate @submit.prevent="save">
        <FieldGroup>
          <Field :data-invalid="(submitted && !draft.markdown.trim()) || undefined">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel :for="`${id}-markdown`">{{ i18n.t('tutorSkillMarkdown') }}</FieldLabel>
              <FilePicker accept=".md,text/markdown" size="sm" :label="i18n.t('tutorSkillImport')" :disabled="busy" @select="importFile" />
            </div>
            <Textarea :id="`${id}-markdown`" v-model="draft.markdown" rows="12" :maxlength="tutorSkillLimits.markdown"
              spellcheck="false" class="font-mono" :aria-invalid="submitted && !draft.markdown.trim()" :aria-describedby="`${id}-markdown-hint`" />
            <FieldDescription :id="`${id}-markdown-hint`">{{ i18n.t('tutorSkillMarkdownHint') }}</FieldDescription>
            <FieldError v-if="submitted && !draft.markdown.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
            <WorkspaceNotice v-if="fileError" tone="error" :text="i18n.t('tutorSkillFileError')" />
          </Field>
          <Field orientation="horizontal">
            <Switch :id="`${id}-enabled`" v-model="draft.enabled" />
            <FieldLabel :for="`${id}-enabled`">{{ i18n.t('tutorSkillEnabled') }}</FieldLabel>
          </Field>
        </FieldGroup>
        <WorkspaceNotice v-if="saving.message.value" tone="error" :text="i18n.t(saving.message.value)">
          <Button v-if="saving.failure.value?.status === 409" variant="outline" size="sm" type="button" :disabled="busy" @click="emit('reload')">
            {{ i18n.t('commonReload') }}
          </Button>
        </WorkspaceNotice>
      </form>

      <FieldSeparator />
      <TutorTrial :draft="trial" :hint="i18n.t('tutorSkillTryHint')" />

      <DialogFooter>
        <Button variant="outline" type="button" :disabled="busy" @click="emit('close')">{{ i18n.t('commonCancel') }}</Button>
        <Button type="submit" :form="`${id}-form`" :disabled="busy || (!!skill && !dirty)">{{ i18n.t('tutorSkillSave') }}</Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>
