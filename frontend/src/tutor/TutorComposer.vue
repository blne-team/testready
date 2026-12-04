<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpIcon, PhotoIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { useI18nStore } from '@/i18n/store'
import { readTutorImage, type TutorAttachment } from './tutorImage'

const props = defineProps<{ label: string; maxLength: number; busy: boolean; disabled?: boolean }>()
const draft = defineModel<string>({ required: true })
const image = defineModel<TutorAttachment | undefined>('image')
const emit = defineEmits<{ send: [] }>()
const i18n = useI18nStore()
const input = ref<HTMLTextAreaElement>()
const picker = ref<HTMLInputElement>()
const preparing = ref(false)
const imageError = ref(false)
const locked = computed(() => props.disabled || props.busy || preparing.value)
const canSend = computed(() => !locked.value && !!(draft.value.trim() || image.value) && draft.value.trim().length <= props.maxLength)
let selection = 0

async function attach(file: File) {
  const request = ++selection
  preparing.value = true
  imageError.value = false
  try {
    const attachment = await readTutorImage(file)
    if (request === selection) image.value = attachment
  } catch {
    if (request === selection) imageError.value = true
  } finally {
    if (request === selection) preparing.value = false
  }
}

function chooseImage(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  if (file && !locked.value) void attach(file)
  field.value = ''
}

function pasteImage(event: ClipboardEvent) {
  if (locked.value) return
  const file = Array.from(event.clipboardData?.files ?? []).find(item => item.type.startsWith('image/'))
  if (!file) return
  if (!event.clipboardData?.getData('text/plain')) event.preventDefault()
  void attach(file)
}

function discardImage() {
  selection++
  preparing.value = false
  imageError.value = false
  image.value = undefined
}

function send() {
  if (!canSend.value) return
  imageError.value = false
  emit('send')
}

function onEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  send()
}

defineExpose({ focus: () => input.value?.focus({ preventScroll: true }), discardImage })
</script>

<template>
  <form class="tutor-composer" @submit.prevent="send">
    <div v-if="$slots.context" class="tutor-context"><slot name="context" /></div>
    <div v-if="image" class="tutor-attachment">
      <img :src="image.preview" :alt="i18n.t('workspaceTutorAttachedImage')" />
      <button type="button" class="tutor-icon" :disabled="busy || disabled" :aria-label="i18n.t('workspaceTutorRemoveImage')" @click="discardImage">
        <XMarkIcon class="size-5" aria-hidden="true" />
      </button>
    </div>
    <p v-if="preparing" class="tutor-meta" role="status">{{ i18n.t('workspaceTutorPreparingImage') }}</p>
    <p v-else-if="imageError" class="tutor-image-error" role="alert">{{ i18n.t('workspaceTutorImageInvalid') }}</p>
    <div class="tutor-field">
      <input ref="picker" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden @change="chooseImage" />
      <button type="button" class="tutor-icon" :disabled="locked" :aria-label="i18n.t('workspaceTutorAttachImage')" @click="picker?.click()">
        <PhotoIcon class="size-5" aria-hidden="true" />
      </button>
      <textarea ref="input" v-model="draft" dir="auto" rows="3" :maxlength="maxLength" :placeholder="label"
        :aria-label="label" :disabled="disabled" :readonly="busy" @keydown.enter="onEnter" @paste="pasteImage" />
      <span v-if="$slots.actions" class="tutor-actions"><slot name="actions" /></span>
      <button class="btn-filled tutor-send" type="submit" :disabled="!canSend" :aria-label="i18n.t('learnSend')">
        <ArrowUpIcon class="size-5" aria-hidden="true" />
      </button>
    </div>
    <div v-if="$slots.tools" class="tutor-tools"><slot name="tools" /></div>
  </form>
</template>

<style scoped>
.tutor-composer {
  display: grid;
  gap: .45rem;
  padding: .65rem var(--tutor-gutter);
  border-top: 1px solid rgb(var(--md-outline-variant));
  background: rgb(var(--md-surface-container-lowest));
}
.tutor-context, .tutor-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .65rem; }
.tutor-attachment { display: flex; align-items: start; gap: .35rem; }
.tutor-attachment img { width: 5.5rem; height: 3.75rem; object-fit: contain; border-radius: .4rem; background: rgb(var(--md-surface-container-low)); }
.tutor-image-error { color: rgb(var(--md-error)); font-size: .825rem; }
.tutor-icon:disabled { opacity: .5; cursor: default; }
.tutor-field {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: end;
  gap: .4rem;
  padding: .3rem;
  border: 1px solid rgb(var(--md-outline-variant));
  border-radius: .85rem;
  background: rgb(var(--md-surface-container-low));
}
.tutor-field:focus-within { border-color: rgb(var(--md-primary)); }
.tutor-field textarea {
  field-sizing: content;
  min-width: 0;
  min-height: 4.75rem;
  max-height: min(14rem, calc(var(--tutor-viewport-height, 100dvh) * .35));
  resize: none;
  padding: .65rem .5rem;
  border-radius: .5rem;
  background: transparent;
  color: rgb(var(--md-on-surface));
  font-size: 1rem;
  line-height: 1.4;
}
.tutor-field textarea::placeholder { color: rgb(var(--md-on-surface-variant)); opacity: 1; }
.tutor-send { width: 2.75rem; height: 2.75rem; padding: 0; }
.tutor-actions { display: flex; align-items: center; gap: .15rem; }
</style>
