<script setup lang="ts">
import { useId } from 'vue'
import { ImagePlus, X } from '@lucide/vue'
import { questionImageLimits, type QuestionImage } from '@testready/shared'
import { questionImageUrl } from '@/app/content/attempts'
import type { RequestMessage } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import FilePicker from '@/ui/controls/FilePicker.vue'
import { storedImageAccept } from '@/ui/documents/image'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'

/** A question's image and the words that stand for it. The set's editor stores the file, so that it goes on while another question is open. */
defineProps<{ disabled: boolean; storing: boolean; message: RequestMessage | null }>()
const image = defineModel<QuestionImage>()
const emit = defineEmits<{ choose: [file: File] }>()
const i18n = useI18nStore()
const id = useId()
</script>

<template>
  <div class="grid gap-3">
    <img v-if="image" :src="questionImageUrl(image.id)" :alt="image.description" v-bind="i18n.content"
      class="max-h-56 max-w-full justify-self-start rounded-lg border bg-figure-backdrop object-contain" decoding="async">
    <div class="flex flex-wrap items-center gap-2">
      <FilePicker v-slot="{ open }" :accept="storedImageAccept" @select="file => emit('choose', file)">
        <Button variant="outline" size="sm" type="button" class="pointer-coarse:h-11" :disabled="disabled || storing" @click="open">
          <Spinner v-if="storing" aria-hidden="true" />
          <ImagePlus v-else aria-hidden="true" />{{ i18n.t(storing ? 'practiceImageUploading' : image ? 'practiceImageReplace' : 'practiceImageAdd') }}
        </Button>
      </FilePicker>
      <Button v-if="image" variant="ghost" size="sm" type="button" class="pointer-coarse:h-11" :disabled="disabled || storing" @click="image = undefined">
        <X aria-hidden="true" />{{ i18n.t('practiceImageRemove') }}
      </Button>
    </div>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <Field v-if="image">
      <FieldLabel :for="id">{{ i18n.t('practiceImageDescription') }}</FieldLabel>
      <Textarea :id="id" :model-value="image.description" v-bind="i18n.content" rows="2" :disabled="disabled || storing" :maxlength="questionImageLimits.descriptionChars"
        :aria-describedby="`${id}-hint`" @update:model-value="description => image = { ...image!, description: String(description) }" />
      <FieldDescription :id="`${id}-hint`">{{ i18n.t('practiceImageDescriptionHint') }}</FieldDescription>
    </Field>
  </div>
</template>
