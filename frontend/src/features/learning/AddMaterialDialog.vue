<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileUp } from '@lucide/vue'
import { newId, learningLimits, studyMaterialLimits, type LearnerMaterialSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import { Textarea } from '@/ui/components/textarea'
import { learning } from './api'

/** Adds pasted text or extracts a local file in the browser before saving its text. */
const props = defineProps<{ learningId: string; count: number }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ added: [material: LearnerMaterialSummary] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const tab = ref<'upload' | 'paste'>('upload')
const file = ref<File>()
const pasteTitle = ref('')
const pasted = ref('')
let pendingPaste: string | undefined
const full = computed(() => props.count >= learningLimits.materials)
let pendingFile: string | undefined

watch(open, visible => {
  if (!visible) return
  message.value = null
  file.value = undefined
  pendingFile = undefined
})

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  file.value = input.files?.[0]
  pendingFile = undefined
  message.value = file.value && file.value.size > learningLimits.uploadBytes ? 'workspaceFileLarge' : null
}

async function store(id: string, title: string, sections: { locator: string; text: string }[], signal: AbortSignal) {
  if (!sections.length) {
    message.value = 'workspaceFileUnreadable'
    return false
  }
  if (sections.length > studyMaterialLimits.sections || sections.reduce((sum, section) => sum + section.text.length, 0) > studyMaterialLimits.text) {
    message.value = 'materialTooLong'
    return false
  }
  const { material } = await learning.addMaterial(props.learningId, id, title, sections, signal)
  if (signal.aborted) return false
  emit('added', material)
  open.value = false
  return true
}

function upload() {
  const chosen = file.value
  if (!chosen) return
  void run(async signal => {
    const { importSections } = await import('@/ui/documentText')
    const imported = await importSections(chosen, signal, n => i18n.t('materialPage', { n })).catch(() => ({ error: 'workspaceFileUnreadable' } as const))
    if (imported.error) {
      if (!signal.aborted) message.value = imported.error
      return
    }
    if (signal.aborted) return
    const title = (chosen.name.replace(/\.[^.]+$/, '').trim() || chosen.name).slice(0, studyMaterialLimits.title)
    pendingFile ??= newId()
    await store(pendingFile, title, imported.sections.map(({ locator, text }) => ({ locator, text })), signal)
  }, undefined, 'learningMaterialError')
}

function paste() {
  const title = pasteTitle.value.trim()
  const text = pasted.value.trim()
  if (!title || !text) return
  pendingPaste ??= newId()
  const id = pendingPaste
  void run(async signal => {
    if (!await store(id, title, [{ locator: '', text }], signal) || signal.aborted) return
    pasteTitle.value = ''
    pasted.value = ''
    pendingPaste = undefined
  }, undefined, 'learningMaterialError')
}

</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{{ i18n.t('learningMaterialAdd') }}</DialogTitle>
        <DialogDescription>{{ i18n.t('learningMaterialAddHint') }}</DialogDescription>
      </DialogHeader>
      <Tabs v-model="tab" class="min-w-0">
        <TabsList class="w-full">
          <TabsTrigger value="upload">{{ i18n.t('learningMaterialUpload') }}</TabsTrigger>
          <TabsTrigger value="paste">{{ i18n.t('learningMaterialPaste') }}</TabsTrigger>
        </TabsList>
        <TabsContent value="upload">
          <form class="grid gap-4 pt-2" @submit.prevent="upload">
            <Field>
              <FieldLabel for="learning-material-file">{{ i18n.t('learningMaterialFile') }}</FieldLabel>
              <Input id="learning-material-file" type="file" accept=".pdf,.txt,.md,.csv,.html,.htm,.docx,.pptx,.xlsx,.xls,.ods,.odt,.epub"
                :disabled="busy || full" @change="chooseFile" />
              <FieldDescription>{{ i18n.t('learningMaterialFileHint', { size: i18n.formatFileSize(learningLimits.uploadBytes) }) }}</FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="submit" :disabled="busy || full || !file || file.size > learningLimits.uploadBytes">
                <FileUp aria-hidden="true" />{{ i18n.t('learningMaterialAdd') }}
              </Button>
            </DialogFooter>
          </form>
        </TabsContent>
        <TabsContent value="paste">
          <form class="grid gap-4 pt-2" @submit.prevent="paste">
            <FieldGroup>
              <Field>
                <FieldLabel for="learning-material-title">{{ i18n.t('materialTitle') }}</FieldLabel>
                <Input id="learning-material-title" v-model="pasteTitle" dir="auto" required :maxlength="studyMaterialLimits.title" :disabled="busy || full" />
              </Field>
              <Field>
                <FieldLabel for="learning-material-text">{{ i18n.t('learningMaterialText') }}</FieldLabel>
                <Textarea id="learning-material-text" v-model="pasted" rows="6" dir="auto" required class="max-h-64" :maxlength="studyMaterialLimits.text" :disabled="busy || full" />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="submit" :disabled="busy || full || !pasted.trim() || !pasteTitle.trim()">{{ i18n.t('learningMaterialAdd') }}</Button>
            </DialogFooter>
          </form>
        </TabsContent>
      </Tabs>
      <WorkspaceNotice v-if="full" :text="i18n.t('learningMaterialLimit')" />
      <WorkspaceNotice v-if="message" :text="i18n.t(message, { size: i18n.formatFileSize(learningLimits.uploadBytes),
        characters: i18n.formatNumber(studyMaterialLimits.text), sections: i18n.formatNumber(studyMaterialLimits.sections) })" tone="error" />
    </DialogContent>
  </Dialog>
</template>
