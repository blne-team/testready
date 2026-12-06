<script setup lang="ts">
import { ref, useId } from 'vue'
import { FileAudio, Trash2 } from '@lucide/vue'
import { recordingLimits, recordingTypes, type LectureRecording } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import LectureMediaPlayer from '../LectureMediaPlayer.vue'
import { isVideo } from '../canvas/playerLocation'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { draftLectureMedia } from './api'

/**
 * A lecture's recording, a player for it, and its timed transcript. Uploading attaches the file to the saved draft
 * revision, so the draft must be saved first; the transcript is edited as WebVTT and saved with the lecture. The file
 * name is known only in the browser that uploaded it, so it is shown for the recording uploaded here.
 */
const props = defineProps<{
  lectureId: string; title: string; revision: number | null; media: LectureRecording | null; locked: boolean; captionsInvalid: boolean; readonly: boolean; uploadMedia: (file: File, duration: number, signal: AbortSignal) => Promise<LectureRecording | undefined>
}>()
const emit = defineEmits<{ remove: [] }>()
const captions = defineModel<string>('captions', { required: true })
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const uploaded = ref<{ mediaId: string; fileName: string }>()

function readDuration(file: File, signal: AbortSignal) {
  const src = URL.createObjectURL(file)
  const element = document.createElement(isVideo(file.type) ? 'video' : 'audio')
  return new Promise<number>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    element.onloadedmetadata = () => resolve(Math.round(element.duration * 1000))
    element.onerror = () => reject(new Error('Unreadable lecture media'))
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
  if (!recordingTypes.some(type => type === file.type) || !file.size || file.size > recordingLimits.bytes) {
    message.value = 'lectureMediaFileError'
    return
  }
  return run(async signal => {
    const duration = await readDuration(file, signal)
    if (!Number.isFinite(duration) || duration <= 0 || duration > recordingLimits.durationMs) {
      message.value = 'lectureMediaFileError'
      return
    }
    const media = await props.uploadMedia(file, duration, signal)
    if (signal.aborted || !media) return
    uploaded.value = { mediaId: media.id, fileName: file.name }
  }, 'lectureMediaUploadError')
}

async function importCaptions(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > recordingLimits.textChars * 4) {
    message.value = 'lectureMediaCaptionsError'
    return
  }
  captions.value = await file.text()
}
</script>

<template>
  <FieldGroup>
    <Field v-if="!readonly">
      <FieldLabel :for="id + '-file'">{{ i18n.t(media ? 'lectureReplaceMedia' : 'lectureUploadMedia') }}</FieldLabel>
      <Input :id="id + '-file'" type="file" accept="video/mp4,audio/mpeg" :disabled="busy || locked || revision === null"
        :aria-describedby="id + '-file-hint'" @change="upload" />
      <FieldDescription :id="id + '-file-hint'">{{ i18n.t(locked || revision === null ? 'lectureMediaSaveFirst' : 'lectureMediaFormats', {
        size: i18n.formatFileSize(recordingLimits.bytes),
        duration: i18n.formatNumber(recordingLimits.durationMs / 60_000, { style: 'unit', unit: 'minute', unitDisplay: 'long' }),
      }) }}</FieldDescription>
    </Field>
    <p v-if="busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('lectureMediaUploading') }}</p>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <template v-if="media">
      <div class="grid gap-1">
        <p v-if="uploaded?.mediaId === media.id" class="flex min-w-0 items-center gap-2 text-sm font-medium">
          <FileAudio class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 wrap-break-word">{{ i18n.t('lectureMediaAttached', { name: uploaded.fileName }) }}</span>
        </p>
        <LectureMediaPlayer :key="media.id" :media="media" :src="draftLectureMedia(lectureId, media.id)" :title="title || i18n.t('lectureMedia')" />
      </div>
      <Field v-if="!readonly">
        <FieldLabel :for="id + '-vtt'">{{ i18n.t('lectureImportCaptions') }}</FieldLabel>
        <Input :id="id + '-vtt'" type="file" accept=".vtt,text/vtt" @change="importCaptions" />
      </Field>
      <Field :data-invalid="captionsInvalid || undefined">
        <FieldLabel :for="id + '-captions'">{{ i18n.t('lectureCaptionText') }}</FieldLabel>
        <Textarea :id="id + '-captions'" v-model="captions" dir="auto" rows="6" spellcheck="false" class="font-mono text-xs"
          :readonly="readonly" :aria-invalid="captionsInvalid" :aria-describedby="id + '-captions-hint'" />
        <FieldError v-if="captionsInvalid" :id="id + '-captions-hint'">{{ i18n.t('lectureMediaCaptionsError') }}</FieldError>
        <FieldDescription v-else :id="id + '-captions-hint'">{{ i18n.t('lectureMediaCaptionsHelp') }}</FieldDescription>
      </Field>
      <Button v-if="!readonly" variant="ghost" type="button" class="justify-self-start" :disabled="busy || locked" @click="emit('remove')">
        <Trash2 aria-hidden="true" />{{ i18n.t('lectureRemoveMedia') }}
      </Button>
    </template>
  </FieldGroup>
</template>
