<script setup lang="ts">
import { computed } from 'vue'
import { Captions, Pause, Play, RotateCcw, X } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { presentationRates } from './useLecturePresentation'

defineProps<{ playing: boolean; loading: boolean; waiting?: boolean }>()
const captions = defineModel<boolean>('captions', { required: true })
const rate = defineModel<number>('rate', { required: true })
const emit = defineEmits<{ toggle: []; replay: []; exit: [] }>()
const i18n = useI18nStore()
const number = computed(() => new Intl.NumberFormat(i18n.locale))
</script>

<template>
  <div class="flex items-center gap-1" :aria-label="i18n.t('lecturePresentation')" role="group">
    <Button variant="secondary" size="icon-sm" class="pointer-coarse:size-10" :disabled="waiting"
      :aria-label="i18n.t(playing ? 'lecturePause' : 'lecturePlay')" :aria-busy="loading" @click="emit('toggle')">
      <Spinner v-if="loading && playing" /><Pause v-else-if="playing" aria-hidden="true" /><Play v-else aria-hidden="true" />
    </Button>
    <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('deckReplay')" :title="i18n.t('deckReplay')" @click="emit('replay')">
      <RotateCcw aria-hidden="true" />
    </Button>
    <NativeSelect :model-value="rate" class="h-8 py-0 ps-2 pe-8 tabular-nums pointer-coarse:h-10"
      :aria-label="i18n.t('lecturePlaybackSpeed')" @update:model-value="rate = Number($event)">
      <NativeSelectOption v-for="speed in presentationRates" :key="speed" :value="speed">{{ number.format(speed) }}×</NativeSelectOption>
    </NativeSelect>
    <Button :variant="captions ? 'secondary' : 'ghost'" size="icon-sm" class="pointer-coarse:size-10" :aria-pressed="captions"
      :aria-label="i18n.t('lectureCaptions')" :title="i18n.t('lectureCaptions')" @click="captions = !captions"><Captions aria-hidden="true" /></Button>
    <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lectureExitPresentation')" :title="i18n.t('lectureExitPresentation')"
      @click="emit('exit')"><X aria-hidden="true" /></Button>
  </div>
</template>
