<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { FileUp } from '@lucide/vue'
import { clockText, materialLimits, newId, type MaterialSection, type OwnMaterial } from '@testready/shared'
import { importOriginal, materialProblemText, originalAccept, originalMaxBytes, originalProblem, transcribesMedia, type MaterialFileProblem } from '@/app/materials'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { documentReading, textSections } from '@/ui/documentText'
import FilePicker from '@/ui/FilePicker.vue'
import TextRecognitionOffer from '@/ui/TextRecognitionOffer.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import DialogContent from '@/ui/DialogContent.vue'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import { Textarea } from '@/ui/components/textarea'
import { learning } from '../api'

/**
 * Adds a material of the learner's own: a file, read into its sections on the device (or transcribed round by round, for
 * audio and video when the site transcribes) and kept as the material's original, or pasted text, of any length. The
 * original is stored first; the material's title then begins it and its sections follow in batches as they are read.
 * A material that could not be finished is removed.
 */
const props = defineProps<{ learningId: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ added: [material: OwnMaterial] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const problem = ref<MaterialFileProblem>()
const tab = ref<'upload' | 'paste'>('upload')
const file = ref<File>()
const pasteTitle = ref('')
const pasted = ref('')
/** While a recording is transcribed, the moment its transcript reaches, in milliseconds. */
const transcribed = ref<number>()
const transcription = computed(transcribesMedia)
const recognition = useTemplateRef('recognition')
const reading = documentReading(i18n, pages => recognition.value!.offer(pages))
/** The ids a retry reuses, so a repeated request stores the same original. */
let pending: { file?: File; key: string } | undefined

watch(open, visible => {
  if (!visible) return
  message.value = null
  problem.value = undefined
  file.value = undefined
  pending = undefined
})

function chooseFile(chosen: File) {
  file.value = chosen
  pending = { file: chosen, key: newId() }
  problem.value = originalProblem(chosen)
}

/**
 * Adds a material titled `title` naming the stored original `file`, whose sections `read` hands to `write` as they are
 * read, beginning the material with the first of them; removes it again when the sections cannot all be written. Whether
 * it was added.
 */
async function add(title: string, file: string | null, signal: AbortSignal,
  read: (write: (sections: MaterialSection[]) => Promise<void>) => Promise<boolean>) {
  const id = newId()
  let writer: Awaited<ReturnType<typeof learning.beginMaterial>> | undefined
  try {
    const complete = await read(async sections => {
      writer ??= await learning.beginMaterial(props.learningId, id, { title, file }, signal)
      await writer.add(sections)
    })
    if (!complete || !writer) {
      if (writer) await learning.removeMaterial(props.learningId, id, signal)
      return false
    }
    const { material } = await writer.finish()
    if (signal.aborted) return false
    emit('added', material)
    open.value = false
    return true
  } catch (error) {
    if (writer) await learning.removeMaterial(props.learningId, id, new AbortController().signal).catch(() => undefined)
    throw error
  }
}

function upload() {
  const chosen = pending
  if (!chosen?.file || originalProblem(chosen.file)) return
  const chosenFile = chosen.file
  problem.value = undefined
  transcribed.value = undefined
  void run(async signal => {
    const title = chosenFile.name.replace(/\.[^.]+$/, '').trim() || chosenFile.name
    await add(title, chosen.key, signal, async write => {
      const read = await importOriginal(chosenFile, chosen.key, learning.materialFiles(props.learningId), reading, signal, async sections => {
        const last = sections.at(-1)
        if (last?.start !== undefined) transcribed.value = last.start
        await write(sections)
      })
      transcribed.value = undefined
      if ('problem' in read) problem.value = read.problem
      return !('problem' in read)
    })
  }, 'learningMaterialError')
}

function paste() {
  const title = pasteTitle.value.trim()
  const text = pasted.value.trim()
  if (!title || !text) return
  problem.value = undefined
  void run(async signal => {
    const sections = textSections(text, reading.labels).map(section => ({ id: newId(), ...section }))
    if (!await add(title, null, signal, async write => (await write(sections), true)) || signal.aborted) return
    pasteTitle.value = ''
    pasted.value = ''
  }, 'learningMaterialError')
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
              <FieldTitle>{{ i18n.t('learningMaterialFile') }}</FieldTitle>
              <div class="flex min-w-0 items-center gap-3">
                <FilePicker :accept="originalAccept()" size="sm" :label="i18n.t('genSelectFile')" :disabled="busy"
                  aria-describedby="learning-material-file-hint" @select="chooseFile" />
                <span v-if="file" class="min-w-0 truncate text-sm" dir="auto" :title="file.name">{{ file.name }}</span>
              </div>
              <FieldDescription id="learning-material-file-hint">
                {{ i18n.t('learningMaterialFileHint', { size: i18n.formatFileSize(originalMaxBytes()) }) }}
                {{ transcription ? i18n.t('materialMediaFormats') : '' }}
              </FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="submit" :disabled="busy || !file || !!originalProblem(file)">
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
                <Input id="learning-material-title" v-model="pasteTitle" dir="auto" required :maxlength="materialLimits.title" :disabled="busy" />
              </Field>
              <Field>
                <FieldLabel for="learning-material-text">{{ i18n.t('learningMaterialText') }}</FieldLabel>
                <Textarea id="learning-material-text" v-model="pasted" rows="6" dir="auto" required class="max-h-64" :disabled="busy" />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="submit" :disabled="busy || !pasted.trim() || !pasteTitle.trim()">{{ i18n.t('learningMaterialAdd') }}</Button>
            </DialogFooter>
          </form>
        </TabsContent>
      </Tabs>
      <p v-if="transcribed !== undefined" class="text-sm text-muted-foreground" role="status">{{ i18n.t('materialTranscribing', { time: clockText(transcribed) }) }}</p>
      <WorkspaceNotice v-if="problem" :text="materialProblemText(i18n, problem)" tone="error" />
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
      <TextRecognitionOffer ref="recognition" />
    </DialogContent>
  </Dialog>
</template>
