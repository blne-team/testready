<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ImagePlus, Sparkles } from '@lucide/vue'
import { canLearn, deckLimits, lectureDraftLimits, newId, slideVisualKinds, type LearningWorkspace, type SlideVisual } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import { imageFileToJpeg, imageSides } from '@/ui/image'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import DeckDiagramFields from './DeckDiagramFields.vue'
import DeckErrors from './DeckErrors.vue'
import DeckTextField from './DeckTextField.vue'
import { makeVisual, visualLabels } from './deckFields'
import { authoring } from '../api'

const props = defineProps<{ lectureId: string; optional?: boolean; materials: LearningWorkspace['materials']; duration?: number }>()
const visual = defineModel<SlideVisual | null>({ required: true })
const emit = defineEmits<{ busy: [busy: boolean] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const id = useId()
const filePicker = ref<HTMLInputElement>()
const prompt = ref('')
const generateOpen = ref(false)
const task = useRequestTask()
const documents = computed(() => props.materials.filter(material => material.document))
const material = computed(() => {
  const selected = visual.value
  return selected?.kind === 'page' ? documents.value.find(entry => entry.id === selected.materialId && entry.revision === selected.revision) : undefined
})
const canGenerate = computed(() => {
  const account = session.account
  return !!account && account.aiCapabilities.includes('image') && canLearn(account, 'ai.image')
})

function chooseKind(value: unknown) {
  const kind = slideVisualKinds.find(entry => entry === value)
  visual.value = kind ? makeVisual(kind) : null
  task.message.value = null
  generateOpen.value = false
}

function chooseDocument(value: unknown) {
  if (visual.value?.kind !== 'page') return
  const selected = documents.value.find(entry => entry.id === value)
  visual.value.materialId = selected?.id ?? ''
  visual.value.revision = selected?.revision ?? 1
  visual.value.page = 1
}

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const target = visual.value
  if (!file || target?.kind !== 'image') return
  const media = newId()
  emit('busy', true)
  try {
    await task.run(async signal => {
      const { blob } = await imageFileToJpeg(file, imageSides.full)
      signal.throwIfAborted()
      await authoring.uploadImage(props.lectureId, media, blob, signal)
      signal.throwIfAborted()
      target.media = media
    }, 'canvasImageError')
  } finally {
    emit('busy', false)
  }
}

async function generate() {
  const target = visual.value
  if (target?.kind !== 'image' || !canGenerate.value || !prompt.value.trim()) return
  emit('busy', true)
  try {
    await task.run(async signal => {
      const { id } = await authoring.generateImage(props.lectureId, prompt.value.trim(), signal)
      signal.throwIfAborted()
      target.media = id
      generateOpen.value = false
      prompt.value = ''
    }, 'deckImageError')
  } finally {
    emit('busy', false)
  }
}
</script>

<template>
  <fieldset class="grid min-w-0 gap-3 rounded-lg border p-3" :disabled="task.busy.value">
    <legend class="px-1 text-sm font-semibold">{{ i18n.t('deckVisual') }}</legend>
    <Field class="gap-1.5">
      <FieldLabel :for="id">{{ i18n.t('deckVisualType') }}</FieldLabel>
      <NativeSelect :id="id" :model-value="visual?.kind ?? ''" @update:model-value="chooseKind">
        <NativeSelectOption v-if="optional" value="">{{ i18n.t('deckNoVisual') }}</NativeSelectOption>
        <NativeSelectOption v-for="kind in slideVisualKinds" :key="kind" :value="kind"
          :disabled="(kind === 'clip' && duration === undefined) || (kind === 'page' && !documents.length)">{{ i18n.t(visualLabels[kind]) }}</NativeSelectOption>
      </NativeSelect>
    </Field>
    <DeckDiagramFields v-if="visual?.kind === 'diagram'" :diagram="visual" />
    <DeckTextField v-else-if="visual?.kind === 'formula'" v-model="visual.tex" :label="i18n.t('deckTex')" path="visual.tex" :max="deckLimits.formulaChars" :rows="2" />
    <template v-else-if="visual?.kind === 'image'">
      <DeckTextField v-model="visual.alt" :label="i18n.t('deckImageAlt')" path="visual.alt" :max="deckLimits.altChars" :rows="2" />
      <div class="flex flex-wrap gap-2">
        <input ref="filePicker" type="file" hidden accept="image/*" @change="upload" />
        <Button type="button" size="sm" variant="outline" @click="filePicker?.click()"><ImagePlus aria-hidden="true" />{{ i18n.t('deckUploadImage') }}</Button>
        <Button v-if="canGenerate" type="button" size="sm" variant="outline" :aria-expanded="generateOpen" @click="generateOpen = !generateOpen">
          <Sparkles aria-hidden="true" />{{ i18n.t('deckGenerateImage') }}
        </Button>
      </div>
      <template v-if="generateOpen && canGenerate">
        <DeckTextField v-model="prompt" :label="i18n.t('deckImagePrompt')" path="" :max="lectureDraftLimits.illustrationPromptChars" :rows="3" />
        <Button type="button" size="sm" class="justify-self-start" :disabled="!prompt.trim()" @click="generate">{{ i18n.t('deckGenerateImage') }}</Button>
      </template>
      <Spinner v-if="task.busy.value" role="status" :aria-label="i18n.t('learningLoading')" />
      <WorkspaceNotice v-if="task.message.value" tone="error" :text="i18n.t(task.message.value)" />
      <DeckErrors path="visual.media" />
    </template>
    <template v-else-if="visual?.kind === 'page'">
      <Field class="gap-1.5">
        <FieldLabel :for="`${id}-document`">{{ i18n.t('lectureChooseMaterial') }}</FieldLabel>
        <NativeSelect :id="`${id}-document`" :model-value="material?.id ?? ''" @update:model-value="chooseDocument" v-bind="i18n.content">
          <NativeSelectOption value="" disabled>{{ i18n.t('lectureChooseMaterial') }}</NativeSelectOption>
          <NativeSelectOption v-for="document in documents" :key="document.id" :value="document.id">{{ document.title }}</NativeSelectOption>
        </NativeSelect>
        <DeckErrors path="visual.materialId" />
      </Field>
      <Field v-if="material" class="gap-1.5">
        <FieldLabel :for="`${id}-page`">{{ i18n.t('deckPage') }}</FieldLabel>
        <Input :id="`${id}-page`" type="number" min="1" :max="material.document?.pages" :model-value="visual.page"
          @update:model-value="visual.page = Number($event)" />
        <DeckErrors path="visual.page" />
      </Field>
    </template>
    <Field v-else-if="visual?.kind === 'clip'" class="gap-1.5">
      <FieldLabel :for="`${id}-start`">{{ i18n.t('deckClipStart') }}</FieldLabel>
      <Input :id="`${id}-start`" type="number" min="0" step="0.001" :max="duration === undefined ? undefined : duration / 1000"
        :model-value="visual.startMs / 1000" @update:model-value="visual.startMs = Math.round(Number($event) * 1000)" />
      <DeckErrors path="visual.startMs" />
    </Field>
    <DeckErrors path="visual" />
  </fieldset>
</template>
