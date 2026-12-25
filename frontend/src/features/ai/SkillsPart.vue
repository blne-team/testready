<script setup lang="ts">
import { ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { useQueryCache } from '@pinia/colada'
import { Download, Pencil, Plus, Trash2 } from '@lucide/vue'
import { newId, tutorSkillLimits, type TutorSkill, type TutorSkillInput } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery, useSave } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import DialogContent from '@/ui/DialogContent.vue'
import { downloadFile } from '@/ui/download'
import FilePicker from '@/ui/FilePicker.vue'
import MovingList from '@/ui/MovingList.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
import { aiApi } from './api'

/** The ways of teaching the assistant may choose, each a `SKILL.md` written here or brought as a file. */
const i18n = useI18nStore()
const id = useId()
const organization = useOrganization()
const locked = !organization.may('ai.config.write')
const { value: skills, busy, message, retry } = useOrganizationQuery(['ai-skills'], aiApi.skills)
const queries = useQueryCache()
const renew = () => Promise.all(['ai-skills', 'ai'].map(key => queries.invalidateQueries({ key: organizationKey(organization.current?.organization.id, [key]) })))

/** The skill being written, kept while its dialog closes; a new one has no revision yet. */
const edited = ref<{ id: string } & TutorSkillInput>({ id: '', markdown: '', enabled: true, revision: null })
const open = ref(false)
const submitted = ref(false)
const unreadable = ref(false)
const save = ({ id: skill, ...input }: { id: string } & TutorSkillInput, signal: AbortSignal) => aiApi.saveSkill(skill, input, signal)
const writing = useSave(save, {
  onSaved() {
    open.value = false
    toast.success(i18n.t('managerSaved'))
    return renew()
  },
  // It becomes what the save goes over; the text stays, for its writer to look at.
  onRefused({ status, details }) {
    if (status === 409 && details.current) edited.value.revision = (details.current as TutorSkill).revision
  }, fallback: 'tutorSkillSaveError',
})
const switching = useSave(save, { onSaved: renew, onRefused: () => void renew(), fallback: 'tutorSkillSaveError' })
const removing = useSave(({ skill }: { skill: TutorSkill; close: () => void }, signal) => aiApi.removeSkill(skill, signal), { onSaved: (_gone, { close }) => { close(); return renew() }, onRefused: () => void renew() })

function begin(skill?: TutorSkill) {
  edited.value = skill ? { id: skill.id, markdown: skill.markdown, enabled: skill.enabled, revision: skill.revision } : { id: newId(), markdown: '---\nname: \ndescription: \n---\n\n', enabled: true, revision: null }
  submitted.value = unreadable.value = false
  writing.clear()
  open.value = true
}
async function bring(file: File) {
  const text = file.size <= tutorSkillLimits.markdown * 4 ? await file.text() : ''
  unreadable.value = !text.trim() || text.length > tutorSkillLimits.markdown
  if (!unreadable.value) edited.value.markdown = text
}
function submit() {
  submitted.value = true
  if (edited.value.markdown.trim()) writing.save(edited.value)
}
const take = ({ name, markdown }: TutorSkill) => downloadFile(`${name}.md`, new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
</script>

<template>
  <div class="grid gap-4">
    <p class="text-sm text-muted-foreground">{{ i18n.t('tutorSkillsDescription') }}</p>
    <Button v-if="!locked" type="button" variant="outline" class="justify-self-start pointer-coarse:h-11" @click="begin()"><Plus aria-hidden="true" />{{ i18n.t('tutorSkillNew') }}</Button>
    <ReadState v-slot="{ value }" :value="skills" :message="message" :busy="busy" @retry="retry">
      <WorkspaceNotice v-if="switching.message.value" tone="error" :text="i18n.t(switching.message.value)" />
      <MovingList v-if="value.length">
        <li v-for="skill in value" :key="skill.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <Switch :model-value="skill.enabled" :disabled="locked || switching.busy.value" :aria-label="i18n.t('tutorSkillEnabledFor', { name: skill.name })" @update:model-value="enabled => switching.save({ id: skill.id, markdown: skill.markdown, enabled, revision: skill.revision })" />
          <span class="grid min-w-0 flex-1 basis-48">
            <span class="font-medium wrap-anywhere"><bdi>{{ skill.name }}</bdi></span>
            <span class="text-sm text-muted-foreground wrap-anywhere"><bdi>{{ skill.description }}</bdi></span>
          </span>
          <span class="flex">
            <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="`${i18n.t('tutorSkillExport')} · ${skill.name}`" :title="i18n.t('tutorSkillExport')" @click="take(skill)"><Download aria-hidden="true" /></Button>
            <template v-if="!locked">
              <Button type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="i18n.t('tutorSkillEdit', { name: skill.name })" :title="i18n.t('tutorSkillEdit', { name: skill.name })" @click="begin(skill)"><Pencil aria-hidden="true" /></Button>
              <ConfirmAction destructive :title="i18n.t('tutorSkillDelete')" :target="skill.name" :description="i18n.t('tutorSkillDeleteEffect')" :confirm-label="i18n.t('tutorSkillDelete')" :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" @confirm="close => removing.save({ skill, close })">
                <Button type="button" variant="ghost" size="icon" class="text-destructive pointer-coarse:size-11" :aria-label="`${i18n.t('tutorSkillDelete')} · ${skill.name}`" :title="i18n.t('tutorSkillDelete')"><Trash2 aria-hidden="true" /></Button>
              </ConfirmAction>
            </template>
          </span>
        </li>
      </MovingList>
      <p v-else class="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{{ i18n.t('tutorSkillsEmpty') }}</p>
    </ReadState>

    <Dialog v-model:open="open">
      <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" @interact-outside="$event.preventDefault()">
        <form class="grid gap-5" novalidate @submit.prevent="submit">
          <DialogHeader><DialogTitle>{{ i18n.t(edited.revision === null ? 'tutorSkillNew' : 'tutorSkillEditTitle') }}</DialogTitle><DialogDescription>{{ i18n.t('tutorSkillInstructionsHint') }}</DialogDescription></DialogHeader>
          <Field>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel :for="`${id}-markdown`">{{ i18n.t('tutorSkillMarkdown') }}</FieldLabel>
              <FilePicker accept=".md,text/markdown" size="sm" :label="i18n.t('tutorSkillImport')" :disabled="writing.busy.value" @select="bring" />
            </div>
            <Textarea :id="`${id}-markdown`" v-model="edited.markdown" rows="12" dir="auto" class="font-mono text-sm" spellcheck="false" :maxlength="tutorSkillLimits.markdown" :disabled="writing.busy.value" :aria-invalid="submitted && !edited.markdown.trim()" :aria-describedby="`${id}-hint`" />
            <FieldDescription :id="`${id}-hint`">{{ i18n.t('tutorSkillMarkdownHint') }}</FieldDescription>
            <FieldError v-if="unreadable">{{ i18n.t('tutorSkillFileError') }}</FieldError>
            <FieldError v-else-if="submitted && !edited.markdown.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <Field orientation="horizontal"><Switch :id="`${id}-enabled`" v-model="edited.enabled" :disabled="writing.busy.value" /><FieldLabel :for="`${id}-enabled`">{{ i18n.t('tutorSkillEnabled') }}</FieldLabel></Field>
          <WorkspaceNotice v-if="writing.message.value" tone="error" :text="i18n.t(writing.message.value)" />
          <DialogFooter><Button type="submit" :disabled="writing.busy.value"><Spinner v-if="writing.busy.value" aria-hidden="true" />{{ i18n.t('learningSave') }}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
