<script setup lang="ts">
import { zoomFactor } from './canvas/canvas-map'
import { Captions, ChevronLeft, ChevronRight, MessageCircleQuestion, Minus, Pause, Play, Plus, X } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'

defineProps<{ index: number; steps: { id: string; text: string }[]; visited: ReadonlySet<string>; playing: boolean; loading: boolean; canAsk: boolean; zoomable: boolean; reading: boolean }>()
const captions = defineModel<boolean>('captions', { required: true })
const emit = defineEmits<{ previous: []; next: []; jump: [index: number]; zoom: [factor: number]; toggle: []; ask: []; exit: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-background px-2 py-1 sm:gap-x-3">
    <div class="flex shrink-0 items-center gap-1" role="group" :aria-label="i18n.t(reading ? 'lectureStepReader' : 'lecturePresentation')">
      <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lecturePreviousStep')" :disabled="index === 0" @click="emit('previous')">
        <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
      </Button>
      <Button v-if="!reading" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t(playing ? 'lecturePause' : 'lecturePlay')" @click="emit('toggle')">
        <Pause v-if="playing" aria-hidden="true" /><Play v-else aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lectureNextStep')" :disabled="index + 1 === steps.length" @click="emit('next')">
        <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
      </Button>
    </div>
    <div class="min-w-0 flex-1 max-sm:order-first max-sm:basis-full [&>[data-slot=native-select-wrapper]]:max-w-full" aria-live="polite">
      <p class="text-xs text-muted-foreground">{{ i18n.t('lectureStepPosition', { step: index + 1, total: steps.length }) }} <span v-if="!reading" class="sr-only">{{ i18n.t('lectureStepsVisited', { done: visited.size, total: steps.length }) }}</span></p>
      <NativeSelect class="h-7 max-w-full truncate border-0 bg-transparent ps-0 pe-9 py-0 font-semibold shadow-none" :title="steps[index]?.text"
        :model-value="String(index)" :aria-label="i18n.t('lectureStep')" v-bind="i18n.content" @update:model-value="emit('jump', Number($event))">
        <NativeSelectOption v-for="(step, position) in steps" :key="step.id" :value="String(position)">
          {{ !reading && visited.has(step.id) && position !== index ? i18n.t('lectureStepVisited', { title: step.text }) : step.text }}
        </NativeSelectOption>
      </NativeSelect>
    </div>
    <p v-if="loading && playing" role="status" class="flex items-center gap-1 text-xs text-muted-foreground"><Spinner />{{ i18n.t('lecturePreparingNarration') }}</p>
    <div class="ms-auto flex shrink-0 items-center gap-1">
      <Button v-if="zoomable" variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('canvasZoomOut')" :title="i18n.t('canvasZoomOut')" @click="emit('zoom', zoomFactor.out)"><Minus aria-hidden="true" /></Button>
      <Button v-if="zoomable" variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('canvasZoomIn')" :title="i18n.t('canvasZoomIn')" @click="emit('zoom', zoomFactor.in)"><Plus aria-hidden="true" /></Button>
      <Button v-if="canAsk" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="i18n.t('lectureAskStep')" @click="emit('ask')">
        <MessageCircleQuestion aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('lectureAskStep') }}</span>
      </Button>
      <Button v-if="!reading" :variant="captions ? 'secondary' : 'ghost'" size="icon-sm" class="pointer-coarse:size-10" :aria-pressed="captions"
        :aria-label="i18n.t('lectureCaptions')" :title="i18n.t('lectureCaptions')" @click="captions = !captions"><Captions aria-hidden="true" /></Button>
      <Button v-if="!reading" variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lectureExitPresentation')" :title="i18n.t('lectureExitPresentation')" @click="emit('exit')">
        <X aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>
