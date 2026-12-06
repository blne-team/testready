<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { ImagePlus, X } from '@lucide/vue'
import { newId, questionImageLimits, rasterImageType, type QuestionImage } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager, questionImageUrl } from './api'

const props = defineProps<{ collectionId: string; disabled: boolean }>()
const image = defineModel<QuestionImage>()
const emit = defineEmits<{ uploading: [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()
const fileInput = ref<HTMLInputElement>()
const validationError = ref<MessageKey>()
const { busy, message, run } = useRequestTask()

watch(busy, value => emit('uploading', value), { flush: 'sync' })

function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || props.disabled || busy.value) return

  void run(async signal => {
    // The Worker checks the bytes too; checking here names the problem before the upload.
    const type = rasterImageType(String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer())))
    validationError.value = !type ? 'practiceImageInvalid' : file.size > questionImageLimits.bytes ? 'practiceImageTooLarge' : undefined
    if (validationError.value || signal.aborted) return
    const imageId = newId()
    await manager(signal).uploadQuestionImage(props.collectionId, imageId, file)
    if (!signal.aborted) image.value = { id: imageId, description: image.value?.description ?? '' }
  }, 'practiceImageUploadFailed')
}

function remove() {
  image.value = undefined
  validationError.value = undefined
  message.value = null
}
</script>

<template>
  <FieldGroup>
    <div class="grid gap-2">
      <p class="text-sm font-medium">{{ i18n.t('practiceImageLabel') }}</p>
      <img v-if="image" :src="questionImageUrl(image.id)" :alt="image.description" v-bind="i18n.content"
        class="max-h-56 max-w-full justify-self-start rounded-lg border bg-background object-contain" decoding="async">
      <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/gif,image/webp" :disabled="disabled || busy" hidden @change="choose">
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" type="button" :disabled="disabled || busy" @click="fileInput?.click()">
          <Spinner v-if="busy" aria-hidden="true" />
          <ImagePlus v-else aria-hidden="true" />
          {{ i18n.t(busy ? 'practiceImageUploading' : image ? 'practiceImageReplace' : 'practiceImageAdd') }}
        </Button>
        <Button v-if="image" variant="ghost" size="sm" type="button" :disabled="disabled || busy" @click="remove">
          <X aria-hidden="true" />{{ i18n.t('practiceImageRemove') }}
        </Button>
      </div>
      <WorkspaceNotice v-if="validationError || message" tone="error"
        :text="i18n.t((validationError || message)!, { limit: i18n.formatFileSize(questionImageLimits.bytes) })" />
    </div>
    <Field v-if="image">
      <FieldLabel :for="id">{{ i18n.t('practiceImageDescription') }}</FieldLabel>
      <Textarea :id="id" v-model="image.description" v-bind="i18n.content" rows="2" :disabled="disabled || busy"
        :maxlength="questionImageLimits.descriptionChars" :aria-describedby="id + '-hint'" />
      <FieldDescription :id="id + '-hint'">{{ i18n.t('practiceImageDescriptionHint') }}</FieldDescription>
    </Field>
  </FieldGroup>
</template>
