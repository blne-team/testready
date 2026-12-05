<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from 'vue'
import { ArrowUp, ImagePlus, Square, X } from '@lucide/vue'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/ui/components/input-group'
import { tutorLimits } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { readTutorImage, type TutorAttachment } from './tutorImage'

const props = defineProps<{ label: string; maxLength: number; busy: boolean; running?: boolean; steering?: boolean; stopping?: boolean; disabled?: boolean }>()
const draft = defineModel<string>({ required: true })
const image = defineModel<TutorAttachment | undefined>('image')
const emit = defineEmits<{ send: []; stop: [] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const imageAllowed = computed(() => !!session.account?.tutorModel?.acceptsImages && !props.busy)
const input = ref<ComponentPublicInstance>()
const picker = ref<HTMLInputElement>()
const preparing = ref(false)
const imageError = ref(false)
const locked = computed(() => props.disabled || (props.busy && !props.running) || props.stopping || preparing.value)
const maxChars = computed(() => props.running ? tutorLimits.steerChars : props.maxLength)
const canSend = computed(() => !locked.value && !props.steering && !!(draft.value.trim() || imageAllowed.value && image.value) && draft.value.trim().length <= maxChars.value)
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
  if (file && !locked.value && imageAllowed.value) void attach(file)
  field.value = ''
}

function pasteImage(event: ClipboardEvent) {
  if (locked.value || !imageAllowed.value) return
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

defineExpose({ focus: () => (input.value?.$el as HTMLTextAreaElement | undefined)?.focus({ preventScroll: true }), discardImage })
</script>

<template>
  <form class="grid shrink-0 gap-2 border-t bg-background p-3" @submit.prevent="send">
    <div v-if="$slots.context" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><slot name="context" /></div>
    <div v-if="image" class="flex items-start gap-1">
      <img :src="image.preview" :alt="i18n.t('workspaceTutorAttachedImage')" class="h-16 w-24 rounded-md bg-muted object-contain" />
      <InputGroupButton size="icon-xs" :disabled="busy || disabled" :aria-label="i18n.t('workspaceTutorRemoveImage')" @click="discardImage">
        <X aria-hidden="true" />
      </InputGroupButton>
    </div>
    <p v-if="preparing" class="text-xs text-muted-foreground" role="status">{{ i18n.t('workspaceTutorPreparingImage') }}</p>
    <p v-else-if="imageError" class="text-xs text-destructive" role="alert">{{ i18n.t('workspaceTutorImageInvalid') }}</p>
    <InputGroup>
      <InputGroupTextarea ref="input" v-model="draft" dir="auto" rows="2" :maxlength="maxChars" :placeholder="running ? i18n.t('workspaceTutorSteerPrompt') : label"
        :aria-label="label" :disabled="disabled" :readonly="busy && !running" class="max-h-[35dvh] min-h-16 text-base md:text-sm"
        @keydown.enter="onEnter" @paste="pasteImage" />
      <InputGroupAddon align="block-end" class="gap-1">
        <input ref="picker" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden @change="chooseImage" />
        <InputGroupButton v-if="imageAllowed" size="icon-sm" :disabled="locked" :aria-label="i18n.t('workspaceTutorAttachImage')" :title="i18n.t('workspaceTutorAttachImage')"
          @click="picker?.click()">
          <ImagePlus aria-hidden="true" />
        </InputGroupButton>
        <slot name="actions" />
        <InputGroupButton v-if="running" type="button" variant="outline" size="sm" :disabled="stopping" @click="emit('stop')">
          <Square aria-hidden="true" />{{ i18n.t(stopping ? 'workspaceTutorStopping' : 'workspaceTutorStop') }}
        </InputGroupButton>
        <InputGroupButton type="submit" variant="default" size="icon-sm" class="ms-auto rounded-full" :disabled="!canSend" :aria-label="i18n.t('learnSend')">
          <ArrowUp aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
    <div v-if="$slots.tools" class="flex flex-wrap gap-2"><slot name="tools" /></div>
  </form>
</template>
