<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { Sparkles, Upload } from '@lucide/vue'
import { newId, tutorSkillLimits, type TutorSkill } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from '@/ui/components/field'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
import { tutorSkillsApi } from './api'

/** Creates or changes a tutor skill, and tries the draft on a sample question before saving it. */
const props = defineProps<{ skill: TutorSkill | null }>()
const emit = defineEmits<{ close: []; saved: [skills: TutorSkill[]]; denied: [] }>()
const i18n = useI18nStore()
const id = useId()
const markdown = ref(props.skill?.markdown ?? '---\nname: \ndescription: \n---\n\n')
const fileInput = ref<HTMLInputElement>()
const fileError = ref(false)
const enabled = ref(props.skill?.enabled ?? true)
const question = ref('')
const answer = shallowRef<string>()
const saving = useRequestTask(() => emit('denied'))
const trying = useRequestTask(() => emit('denied'))
const busy = computed(() => saving.busy.value || trying.busy.value)
async function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  fileError.value = false
  try {
    const contents = await file.text()
    if (!contents.trim() || contents.length > tutorSkillLimits.markdown) throw new Error()
    markdown.value = contents
  } catch {
    fileError.value = true
  }
}

function save() {
  void saving.run(async signal => {
    const result = await tutorSkillsApi(signal).save(props.skill?.id ?? newId(),
      { markdown: markdown.value, enabled: enabled.value, revision: props.skill?.revision ?? null })
    if (!signal.aborted) emit('saved', result.skills)
  }, undefined, 'tutorSkillSaveError')
}

function tryIt() {
  answer.value = undefined
  void trying.run(async signal => {
    const result = await tutorSkillsApi(signal).trial({ markdown: markdown.value, question: question.value.trim(), locale: i18n.locale })
    if (!signal.aborted) answer.value = result.explanation
  }, undefined, 'tutorSkillTryError')
}
</script>

<template>
  <Dialog :open="true" @update:open="open => { if (!open && !busy) emit('close') }">
    <DialogScrollContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{{ i18n.t(skill ? 'tutorSkillEditTitle' : 'tutorSkillNewTitle') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('tutorSkillInstructionsHint') }}</DialogDescription>
      </DialogHeader>
      <form :id="`${id}-form`" class="grid gap-6" :aria-busy="saving.busy.value" @submit.prevent="save">
        <FieldGroup>
          <Field>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel :for="`${id}-markdown`">{{ i18n.t('tutorSkillMarkdown') }}</FieldLabel>
              <input ref="fileInput" type="file" accept=".md,text/markdown" hidden @change="importFile" />
              <Button type="button" size="sm" variant="outline" :disabled="busy" @click="fileInput?.click()">
                <Upload aria-hidden="true" />{{ i18n.t('tutorSkillImport') }}
              </Button>
            </div>
            <Textarea :id="`${id}-markdown`" v-model="markdown" required rows="12" :maxlength="tutorSkillLimits.markdown"
              spellcheck="false" class="font-mono" :aria-describedby="`${id}-markdown-hint`" />
            <FieldDescription :id="`${id}-markdown-hint`">{{ i18n.t('tutorSkillMarkdownHint') }}</FieldDescription>
            <WorkspaceNotice v-if="fileError" tone="error" :text="i18n.t('tutorSkillFileError')" />
          </Field>
          <Field orientation="horizontal">
            <Switch :id="`${id}-enabled`" v-model="enabled" />
            <FieldLabel :for="`${id}-enabled`">{{ i18n.t('tutorSkillEnabled') }}</FieldLabel>
          </Field>
        </FieldGroup>
        <WorkspaceNotice v-if="saving.message.value" tone="error" :text="i18n.t(saving.message.value)" />
      </form>

      <FieldSeparator />
      <form class="grid gap-3" :aria-busy="trying.busy.value" @submit.prevent="tryIt">
        <Field>
          <FieldLabel :for="`${id}-question`">{{ i18n.t('tutorSkillTryQuestion') }}</FieldLabel>
          <Textarea :id="`${id}-question`" v-model="question" required rows="2" :maxlength="tutorSkillLimits.question"
            :aria-describedby="`${id}-question-hint`" />
          <FieldDescription :id="`${id}-question-hint`">{{ i18n.t('tutorSkillTryHint') }}</FieldDescription>
        </Field>
        <div>
          <Button type="submit" variant="outline" :disabled="busy || !markdown.trim() || !question.trim()">
            <Sparkles aria-hidden="true" />{{ i18n.t('tutorSkillTry') }}
          </Button>
        </div>
        <p v-if="trying.busy.value" class="text-sm text-muted-foreground" role="status">{{ i18n.t('managerLoading') }}</p>
        <WorkspaceNotice v-if="trying.message.value" tone="error" :text="i18n.t(trying.message.value)" />
        <section v-if="answer" class="rounded-lg border bg-muted/40 p-3" :aria-label="i18n.t('tutorSkillTryAnswer')">
          <h3 class="mb-2 text-sm font-medium">{{ i18n.t('tutorSkillTryAnswer') }}</h3>
          <MarkdownText :text="answer" :lang="i18n.locale" tutor />
        </section>
      </form>

      <DialogFooter>
        <Button variant="outline" :disabled="busy" @click="emit('close')">{{ i18n.t('practiceCancel') }}</Button>
        <Button type="submit" :form="`${id}-form`" :disabled="busy || !markdown.trim()">{{ i18n.t('tutorSkillSave') }}</Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>
