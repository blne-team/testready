<script setup lang="ts">
import { useId, watch } from 'vue'
import { ImagePlus, X } from '@lucide/vue'
import { newId, questionImageLimits, type QuestionImage } from '@testready/shared'
import { prepareStoredImage } from '@/app/storedImages'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import FilePicker from '@/ui/FilePicker.vue'
import { storedImageAccept } from '@/ui/image'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { catalogImageUrl } from '@/app/catalogFiles'
import { managerApi } from './api'

const props = defineProps<{ collectionId: string; disabled: boolean }>()
const image = defineModel<QuestionImage>()
const emit = defineEmits<{ uploading: [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()

watch(busy, value => emit('uploading', value), { flush: 'sync' })

function choose(file: File) {
  if (props.disabled || busy.value) return

  void run(async signal => {
    const { blob } = await prepareStoredImage(file)
    if (signal.aborted) return
    const imageId = newId()
    await managerApi.uploadQuestionImage(props.collectionId, imageId, blob, signal)
    if (!signal.aborted) image.value = { id: imageId, description: image.value?.description ?? '' }
  }, 'practiceImageUploadFailed')
}

function remove() {
  image.value = undefined
  message.value = null
}
</script>

<template>
  <FieldGroup>
    <div class="grid gap-2">
      <p class="text-sm font-medium">{{ i18n.t('practiceImageLabel') }}</p>
      <img v-if="image" :src="catalogImageUrl(image.id)" :alt="image.description" v-bind="i18n.content"
        class="max-h-56 max-w-full justify-self-start rounded-lg border bg-background object-contain" decoding="async">
      <div class="flex flex-wrap items-center gap-2">
        <FilePicker :accept="storedImageAccept" size="sm" :disabled="disabled || busy"
          :label="i18n.t(busy ? 'practiceImageUploading' : image ? 'practiceImageReplace' : 'practiceImageAdd')" @select="choose">
          <template #icon>
            <Spinner v-if="busy" aria-hidden="true" />
            <ImagePlus v-else aria-hidden="true" />
          </template>
        </FilePicker>
        <Button v-if="image" variant="ghost" size="sm" type="button" :disabled="disabled || busy" @click="remove">
          <X aria-hidden="true" />{{ i18n.t('practiceImageRemove') }}
        </Button>
      </div>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    </div>
    <Field v-if="image">
      <FieldLabel :for="id">{{ i18n.t('practiceImageDescription') }}</FieldLabel>
      <Textarea :id="id" :model-value="image.description" v-bind="i18n.content" rows="2" :disabled="disabled || busy"
        @update:model-value="description => image = { ...image!, description: String(description) }"
        :maxlength="questionImageLimits.descriptionChars" :aria-describedby="id + '-hint'" />
      <FieldDescription :id="id + '-hint'">{{ i18n.t('practiceImageDescriptionHint') }}</FieldDescription>
    </Field>
  </FieldGroup>
</template>
