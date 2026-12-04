<script setup lang="ts">
import { ref, useId } from 'vue'
import { FileAudio, Trash2 } from '@lucide/vue'
import { lessonMediaLimits, lessonMediaTypes, type LessonMedia } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import LessonMediaPlayer from '@/ui/LessonMediaPlayer.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { draftLessonMedia, manager } from './api'

/**
 * A lesson's recording, a player for it, and its timed transcript. Uploading attaches the file to the saved draft
 * revision, so the draft must be saved first; the transcript is edited as WebVTT and saved with the lesson. The file
 * name is known only in the browser that uploaded it, so it is shown for the recording uploaded here.
 */
const props = defineProps<{
  lessonId: string; title: string; revision: number | null; media: LessonMedia | null; locked: boolean; captionsInvalid: boolean; readonly: boolean
}>()
const emit = defineEmits<{ uploaded: []; remove: []; denied: [] }>()
const captions = defineModel<string>('captions', { required: true })
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const uploaded = ref<{ mediaId: string; fileName: string }>()

function readDuration(file: File, signal: AbortSignal) {
  const src = URL.createObjectURL(file)
  const element = document.createElement(file.type === 'video/mp4' ? 'video' : 'audio')
  return new Promise<number>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    element.onloadedmetadata = () => resolve(Math.round(element.duration * 1000))
    element.onerror = () => reject(new Error('Unreadable lesson media'))
    element.preload = 'metadata'
    element.src = src
  }).finally(() => { element.removeAttribute('src'); element.load(); URL.revokeObjectURL(src) })
}

function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const revision = props.revision
  if (!file || revision === null || props.locked) return
  if (!lessonMediaTypes.some(type => type === file.type) || !file.size || file.size > lessonMediaLimits.bytes) {
    message.value = 'lessonMediaFileError'
    return
  }
  return run(async signal => {
    const duration = await readDuration(file, signal)
    if (!Number.isFinite(duration) || duration <= 0 || duration > lessonMediaLimits.durationMs) {
      message.value = 'lessonMediaFileError'
      return
    }
    const { media } = await manager(signal).uploadLessonMedia(props.lessonId, revision, duration, file)
    if (signal.aborted) return
    uploaded.value = { mediaId: media.id, fileName: file.name }
    emit('uploaded')
  }, undefined, 'lessonMediaUploadError')
}

async function importCaptions(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > lessonMediaLimits.textChars * 4) {
    message.value = 'lessonMediaCaptionsError'
    return
  }
  captions.value = await file.text()
}
</script>

<template>
  <FieldGroup>
    <Field v-if="!readonly">
      <FieldLabel :for="id + '-file'">{{ i18n.t(media ? 'lessonReplaceMedia' : 'lessonUploadMedia') }}</FieldLabel>
      <Input :id="id + '-file'" type="file" accept="video/mp4,audio/mpeg" :disabled="busy || locked || revision === null"
        :aria-describedby="id + '-file-hint'" @change="upload" />
      <FieldDescription :id="id + '-file-hint'">{{ i18n.t(locked || revision === null ? 'lessonMediaSaveFirst' : 'lessonMediaFormats') }}</FieldDescription>
    </Field>
    <p v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('lessonMediaUploading') }}</p>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <template v-if="media">
      <div class="grid gap-1">
        <p v-if="uploaded?.mediaId === media.id" class="flex min-w-0 items-center gap-2 text-sm font-medium">
          <FileAudio class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 wrap-break-word">{{ i18n.t('lessonMediaAttached', { name: uploaded.fileName }) }}</span>
        </p>
        <LessonMediaPlayer :key="media.id" :media="media" :src="draftLessonMedia(lessonId, media.id)" :title="title || i18n.t('lessonMedia')" />
      </div>
      <Field v-if="!readonly">
        <FieldLabel :for="id + '-vtt'">{{ i18n.t('lessonImportCaptions') }}</FieldLabel>
        <Input :id="id + '-vtt'" type="file" accept=".vtt,text/vtt" @change="importCaptions" />
      </Field>
      <Field :data-invalid="captionsInvalid || undefined">
        <FieldLabel :for="id + '-captions'">{{ i18n.t('lessonCaptionText') }}</FieldLabel>
        <Textarea :id="id + '-captions'" v-model="captions" dir="auto" rows="6" spellcheck="false" class="font-mono text-xs"
          :readonly="readonly" :aria-invalid="captionsInvalid" :aria-describedby="id + '-captions-hint'" />
        <FieldError v-if="captionsInvalid" :id="id + '-captions-hint'">{{ i18n.t('lessonMediaCaptionsError') }}</FieldError>
        <FieldDescription v-else :id="id + '-captions-hint'">{{ i18n.t('lessonMediaCaptionsHelp') }}</FieldDescription>
      </Field>
      <Button v-if="!readonly" variant="ghost" type="button" class="justify-self-start" @click="emit('remove')">
        <Trash2 aria-hidden="true" />{{ i18n.t('lessonRemoveMedia') }}
      </Button>
    </template>
  </FieldGroup>
</template>
