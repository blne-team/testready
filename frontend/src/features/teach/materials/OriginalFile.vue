<script setup lang="ts">
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { ExternalLink, Upload, X } from '@lucide/vue'
import { clockText, materialFileLimits, newId, type MaterialFile, type MaterialSection } from '@testready/shared'
import { importOriginal, materialProblemText, originalAccept, originalMaxBytes, transcribesMedia, type ImportProgress, type MaterialFileProblem } from '@/app/content/materials'
import { useRequestTask } from '@/app/requests/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { documentReading } from '@/ui/documents/documentText'
import { domainIcons } from '@/ui/domainIcons'
import FileDrop from '@/ui/controls/FileDrop.vue'
import FilePicker from '@/ui/controls/FilePicker.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import TextRecognitionOffer from '@/ui/documents/TextRecognitionOffer.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { materialsApi } from './api'

/**
 * The original of a material: brought by dropping or choosing a file, whose text is read here (a recording's by the
 * organization's transcription) and which is then stored, with how far that is; and once it is there, what it is, opening it
 * at `href`, and putting another in its place. A page whose `first` step this is asks for it with room to drop it.
 */
const props = defineProps<{ file: MaterialFile | null; courseId: string; href?: string; locked: boolean; disabled: boolean; first: boolean }>()
/** Whether a file is being read and stored. */
const importing = defineModel<boolean>('importing', { required: true })
const emit = defineEmits<{ imported: [original: { file: MaterialFile; sections: MaterialSection[] }]; removed: [] }>()
const i18n = useI18nStore()
const id = useId()
const recognition = useTemplateRef('recognition')
const { busy, message, run, cancel } = useRequestTask()
watch(busy, now => { importing.value = now }, { flush: 'sync' })

const problem = ref<MaterialFileProblem>()
const progress = shallowRef<ImportProgress>({ stage: 'reading' })
/** The file being brought, under the key it is stored by, which trying again keeps so that it is stored once. */
const chosen = shallowRef<{ file: File; key: string }>()

function bring(file: File, key = newId()) {
  chosen.value = { file, key }
  problem.value = undefined
  progress.value = { stage: 'reading' }
  return run(async signal => {
    const result = await importOriginal(file, key, materialsApi.originals(props.courseId), documentReading(i18n, pages => recognition.value!.offer(pages)), signal,
      now => { if (!signal.aborted) progress.value = now })
    if (signal.aborted) return
    if ('problem' in result) problem.value = result.problem
    else emit('imported', result)
  }, 'materialFileUploadError')
}

const stages = { reading: 'workspaceReadingFile', recognizing: 'teachMaterialRecognizing', storing: 'teachMaterialStoring', transcribing: 'teachMaterialTranscribing' } as const satisfies Record<ImportProgress['stage'], TextKey>
/** How much of the stage is done, where that is known: a file sent in one request says nothing until it is there. */
const done = computed(() => {
  const now = progress.value
  if (now.stage === 'storing') return now.bytes > materialFileLimits.partBytes
    ? { value: now.sent, max: now.bytes, text: i18n.t('teachMaterialStored', { sent: i18n.formatFileSize(now.sent), size: i18n.formatFileSize(now.bytes) }) } : null
  if (now.stage === 'transcribing') return now.until === undefined ? null : { text: i18n.t('materialTranscribing', { time: clockText(now.until) }) }
  return now.pages ? { value: now.page!, max: now.pages, text: i18n.t('boardPagePosition', { n: i18n.n(now.page!), total: i18n.n(now.pages) }) } : null
})
</script>

<template>
  <div v-if="busy && chosen" class="grid gap-4 rounded-2xl border p-5">
    <div class="flex items-start gap-4">
      <Spinner class="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
      <div class="grid min-w-0 flex-1 gap-1">
        <p class="font-medium wrap-anywhere"><bdi>{{ chosen.file.name }}</bdi></p>
        <p class="text-sm text-muted-foreground" role="status">{{ i18n.t(stages[progress.stage]) }}</p>
      </div>
      <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="cancel">{{ i18n.t('commonCancel') }}</Button>
    </div>
    <div v-if="done" class="grid gap-1.5">
      <ProgressBar v-if="done.max" :value="done.value" :max="done.max" :label="i18n.t(stages[progress.stage])" />
      <p class="text-sm text-muted-foreground tabular-nums">{{ done.text }}</p>
    </div>
  </div>
  <div v-else class="grid gap-3">
    <div v-if="file" class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border p-4">
      <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-secondary-foreground"><domainIcons.material class="size-5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1 basis-56">
        <p class="font-medium wrap-anywhere"><bdi>{{ file.name }}</bdi></p>
        <p class="text-sm text-muted-foreground">{{ i18n.t('teachMaterialOriginal') }} · {{ i18n.formatFileSize(file.bytes) }}</p>
        <p v-if="!locked" :id="`${id}-replace`" class="text-sm text-muted-foreground">{{ i18n.t('materialFileReplaceHint') }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <Button v-if="href" as-child variant="outline" size="sm" class="pointer-coarse:h-11"><a :href="href" target="_blank" rel="noopener">{{ i18n.t('materialFileOpen') }}<ExternalLink aria-hidden="true" /></a></Button>
        <template v-if="!locked">
          <FilePicker v-slot="{ open }" :accept="originalAccept()" @select="bring">
            <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="disabled" :aria-describedby="`${id}-replace`" @click="open"><Upload aria-hidden="true" />{{ i18n.t('teachMaterialReplace') }}</Button>
          </FilePicker>
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="disabled" :aria-label="i18n.t('materialFileRemove')" @click="emit('removed')"><X aria-hidden="true" /></Button>
        </template>
      </div>
    </div>
    <FileDrop v-else-if="first" :accept="originalAccept()" :label="i18n.t('teachMaterialDrop')" @select="bring">
      {{ i18n.t('workspaceUploadFormats') }} {{ transcribesMedia() ? i18n.t('materialMediaFormats') : '' }} {{ i18n.t('teachMaterialUpTo', { size: i18n.formatFileSize(originalMaxBytes()) }) }}
    </FileDrop>
    <div v-else class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed p-4">
      <p class="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">{{ i18n.t('teachMaterialNoOriginal') }}</p>
      <FilePicker v-slot="{ open }" :accept="originalAccept()" @select="bring">
        <Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :disabled="disabled" @click="open"><Upload aria-hidden="true" />{{ i18n.t('materialImport') }}</Button>
      </FilePicker>
    </div>
    <WorkspaceNotice v-if="problem" tone="error" :text="materialProblemText(i18n, problem)" />
    <WorkspaceNotice v-else-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="chosen" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="bring(chosen.file, chosen.key)">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
  </div>
  <TextRecognitionOffer ref="recognition" />
</template>
