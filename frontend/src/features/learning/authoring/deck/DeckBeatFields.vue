<script setup lang="ts">
import { computed, useId } from 'vue'
import { Plus, Trash2 } from '@lucide/vue'
import { deckLimits, slideFocus, slideNarration, type LectureSlide } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import DeckErrors from './DeckErrors.vue'
import DeckTextField from './DeckTextField.vue'
import { focusLabel } from './deckFields'

const props = defineProps<{ slide: LectureSlide }>()
const i18n = useI18nStore()
const id = useId()
const choices = computed(() => slideFocus(props.slide))
</script>

<template>
  <fieldset class="grid min-w-0 gap-3 rounded-lg border p-3">
    <legend class="px-1 text-sm font-semibold">{{ i18n.t('lectureNarration') }}</legend>
    <p class="flex justify-between gap-2 text-xs text-muted-foreground">
      <span>{{ i18n.t('deckNarrationWords', { min: deckLimits.minNarrationWords, max: deckLimits.maxNarrationWords }) }}</span>
      <span class="tabular-nums">{{ slideNarration(slide).length }} / {{ deckLimits.narrationChars }}</span>
    </p>
    <div v-for="(beat, index) in slide.narration" :key="index" class="grid min-w-0 gap-2 border-b pb-3">
      <DeckTextField v-model="beat.say" :label="i18n.t('deckNumbered', { label: i18n.t('deckBeat'), n: index + 1 })"
        :path="`narration.${index}.say`" :max="deckLimits.beatChars" :rows="3" />
      <div class="flex items-end gap-2">
        <Field class="min-w-0 flex-1 gap-1.5">
          <FieldLabel :for="`${id}-${index}`">{{ i18n.t('deckFocus') }}</FieldLabel>
          <NativeSelect :id="`${id}-${index}`" class="w-full" :model-value="beat.focus ?? ''"
            @update:model-value="beat.focus = String($event) || null">
            <NativeSelectOption value="">{{ i18n.t('deckWholeSlide') }}</NativeSelectOption>
            <NativeSelectOption v-if="beat.focus && !choices.includes(beat.focus)" :value="beat.focus" disabled>{{ i18n.t('deckMissingFocus') }}</NativeSelectOption>
            <NativeSelectOption v-for="focus in choices" :key="focus" :value="focus">{{ focusLabel(focus, i18n.t) }}</NativeSelectOption>
          </NativeSelect>
          <DeckErrors :path="`narration.${index}.focus`" />
        </Field>
        <Button type="button" variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasDelete')" :disabled="slide.narration.length <= 1"
          @click="slide.narration.splice(index, 1)"><Trash2 aria-hidden="true" /></Button>
      </div>
    </div>
    <DeckErrors path="narration" />
    <Button type="button" variant="outline" size="sm" class="justify-self-start" :disabled="slide.narration.length >= deckLimits.beats"
      @click="slide.narration.push({ say: '', focus: null })"><Plus aria-hidden="true" />{{ i18n.t('deckAddBeat') }}</Button>
  </fieldset>
</template>
