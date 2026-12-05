<script setup lang="ts">
import { canvasLimits, canvasSizes, type CanvasItem, type CanvasShape } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'

defineProps<{ item: CanvasItem }>()
const emit = defineEmits<{ change: [fields: Partial<CanvasShape>]; pickQuiz: [] }>()
const i18n = useI18nStore()

function setCue(value: string) {
  const cue = Number(value)
  if (value === '') emit('change', { cue: undefined })
  else if (Number.isInteger(cue) && cue >= 1 && cue <= canvasLimits.cues) emit('change', { cue })
}

function resizeFrame(axis: 'width' | 'height', value: string) {
  const size = Number(value)
  const min = axis === 'height' ? canvasSizes.step.title + canvasSizes.step.padding : canvasSizes.step.padding * 2
  if (Number.isInteger(size) && size >= min && size <= canvasLimits.dimension) emit('change', { [axis]: size })
}

</script>

<template>
  <aside class="absolute end-2 top-10 z-10 grid max-h-[calc(100%-6rem)] w-60 max-w-[calc(100%-1rem)] gap-3 overflow-y-auto rounded-lg border bg-popover p-3 shadow-sm"
    :aria-label="i18n.t('lectureItemProperties')">
    <template v-if="item.kind === 'step'">
      <Field>
        <FieldLabel for="step-title">{{ i18n.t('lectureStepTitle') }}</FieldLabel>
        <Input id="step-title" :model-value="item.text" :maxlength="canvasLimits.text" v-bind="i18n.content"
          @update:model-value="emit('change', { text: String($event) })" />
      </Field>
      <Field>
        <FieldLabel for="step-narration">{{ i18n.t('lectureNarration') }}</FieldLabel>
        <Textarea id="step-narration" :model-value="item.narration ?? ''" :maxlength="canvasLimits.narration" rows="4" v-bind="i18n.content"
          @update:model-value="emit('change', { narration: String($event) || undefined })" />
      </Field>
      <div class="grid grid-cols-2 gap-2">
        <Field v-for="axis in (['width', 'height'] as const)" :key="axis">
          <FieldLabel :for="'step-' + axis">{{ i18n.t(axis === 'width' ? 'lectureFrameWidth' : 'lectureFrameHeight') }}</FieldLabel>
          <Input :id="'step-' + axis" type="number" :model-value="item[axis]" :max="canvasLimits.dimension"
            @change="resizeFrame(axis, ($event.target as HTMLInputElement).value)" />
        </Field>
      </div>
    </template>
    <template v-else>
      <Button v-if="item.kind === 'quiz'" variant="outline" size="sm" @click="emit('pickQuiz')">{{ i18n.t('lectureChangeQuestion') }}</Button>
      <Field>
        <FieldLabel for="item-cue">{{ i18n.t('lectureCue') }}</FieldLabel>
        <Input id="item-cue" :key="item.id" type="number" min="1" :max="canvasLimits.cues" :model-value="item.cue ?? ''"
          :placeholder="i18n.t('lectureCueAtStart')" @change="setCue(($event.target as HTMLInputElement).value)" />
      </Field>
    </template>
  </aside>
</template>
