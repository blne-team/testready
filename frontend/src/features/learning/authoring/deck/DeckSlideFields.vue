<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Plus, Trash2 } from '@lucide/vue'
import {
  deckLimits, type LearningWorkspace, type LectureSlide, type MaterialReference, type QuizQuestionRef, type SlideVisual,
} from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import LectureQuizPicker from '../LectureQuizPicker.vue'
import type { BankQuestions } from '../useBankQuestions'
import DeckBeatFields from './DeckBeatFields.vue'
import DeckErrors from './DeckErrors.vue'
import DeckTableFields from './DeckTableFields.vue'
import DeckTextField from './DeckTextField.vue'
import DeckTextList from './DeckTextList.vue'
import DeckVisualFields from './DeckVisualFields.vue'
import { removeFocus } from './deckFields'
import { calloutLabels } from '../../deck/slideContext'
import { referenceLabel } from '../../sourceLabel'

const props = defineProps<{
  slide: LectureSlide; lectureId: string; bank: BankQuestions
  materials: LearningWorkspace['materials']; banks: LearningWorkspace['banks']
  references: MaterialReference[]; duration?: number
}>()
const emit = defineEmits<{ busy: [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()
const pickingQuiz = ref(false)
const documentMaterials = computed(() => props.materials.filter(material =>
  props.references.some(reference => reference.materialId === material.id && reference.revision === material.revision)))
const referenceKey = ({ materialId, revision, sectionId }: MaterialReference) => `${materialId}:${revision}:${sectionId}`
const selected = computed(() => new Set(props.slide.sources.map(referenceKey)))
const sources = computed(() => props.references.flatMap(reference => {
  const label = referenceLabel(props.materials, reference)
  return label ? [{ reference, label }] : []
}))

function toggleSource(reference: MaterialReference, checked: boolean) {
  if (checked) props.slide.sources.push(reference)
  else props.slide.sources = props.slide.sources.filter(source => referenceKey(source) !== referenceKey(reference))
}

function setVisual(value: SlideVisual | null) {
  const slide = props.slide
  if (slide.layout === 'visual' && value) slide.visual = value
  if (slide.layout === 'concept' || slide.layout === 'example') slide.visual = value
  if (!value) for (const beat of slide.narration) if (beat.focus === 'visual') beat.focus = null
}

const tones = Object.keys(calloutLabels) as (keyof typeof calloutLabels)[]
function setCallout(value: unknown) {
  const slide = props.slide
  if (slide.layout !== 'concept') return
  const tone = tones.find(entry => entry === value)
  if (tone) slide.callout = { tone, text: slide.callout?.text ?? '' }
  else {
    slide.callout = null
    for (const beat of slide.narration) if (beat.focus === 'callout') beat.focus = null
  }
}

function chooseQuestion(question: QuizQuestionRef) {
  if (props.slide.layout !== 'quiz') return
  props.slide.question = question
  pickingQuiz.value = false
}
</script>

<template>
  <div class="grid gap-4">
    <DeckTextField v-model="slide.title" :label="i18n.t('deckSlideTitle')" :max="deckLimits.titleChars" path="title" />
    <template v-if="slide.layout === 'title'">
      <DeckTextField v-model="slide.subtitle" :label="i18n.t('deckSubtitle')" :max="deckLimits.subtitleChars" path="subtitle" :rows="2" />
      <DeckTextList v-model="slide.objectives" :label="i18n.t('deckObjective')" :add-label="i18n.t('deckAddObjective')" path="objectives" :limit="deckLimits.objectives" :max="deckLimits.pointChars"
        @removed="removeFocus(slide, 'objective', $event)" />
    </template>
    <DeckTextList v-if="slide.layout === 'concept' || slide.layout === 'summary'" v-model="slide.points" :label="i18n.t('deckPoint')" :add-label="i18n.t('deckAddPoint')" path="points"
      :limit="slide.layout === 'summary' ? deckLimits.summaryPoints : deckLimits.points" :max="deckLimits.pointChars" @removed="removeFocus(slide, 'point', $event)" />
    <template v-if="slide.layout === 'concept'">
      <Field class="gap-1.5">
        <FieldLabel :for="`${id}-callout`">{{ i18n.t('deckCallout') }}</FieldLabel>
        <NativeSelect :id="`${id}-callout`" :model-value="slide.callout?.tone ?? ''" @update:model-value="setCallout">
          <NativeSelectOption value="">{{ i18n.t('deckNoCallout') }}</NativeSelectOption>
          <NativeSelectOption v-for="tone in tones" :key="tone" :value="tone">{{ i18n.t(calloutLabels[tone]) }}</NativeSelectOption>
        </NativeSelect>
      </Field>
      <DeckTextField v-if="slide.callout" v-model="slide.callout.text" :label="i18n.t('deckCallout')" :max="deckLimits.paragraphChars" path="callout.text" :rows="3" />
    </template>
    <template v-if="slide.layout === 'formula'">
      <DeckTextField v-model="slide.tex" :label="i18n.t('deckTex')" :max="deckLimits.formulaChars" path="tex" :rows="2" />
      <fieldset v-for="(entry, index) in slide.legend" :key="index" class="grid gap-2 rounded-md border p-2">
        <legend class="px-1 text-sm font-medium">{{ i18n.t('deckNumbered', { label: i18n.t('deckLegend'), n: index + 1 }) }}</legend>
        <DeckTextField v-model="entry.symbol" :label="i18n.t('deckSymbol')" :max="deckLimits.symbolChars" :path="`legend.${index}.symbol`" />
        <DeckTextField v-model="entry.meaning" :label="i18n.t('deckMeaning')" :max="deckLimits.meaningChars" :path="`legend.${index}.meaning`" />
        <Button type="button" variant="ghost" size="icon-sm" class="justify-self-end" :aria-label="i18n.t('canvasDelete')"
          :disabled="slide.legend.length <= 1" @click="slide.legend.splice(index, 1); removeFocus(slide, 'legend', index)"><Trash2 aria-hidden="true" /></Button>
      </fieldset>
      <DeckErrors path="legend" />
      <Button type="button" variant="outline" size="sm" class="justify-self-start" :disabled="slide.legend.length >= deckLimits.legend"
        @click="slide.legend.push({ symbol: '', meaning: '' })"><Plus aria-hidden="true" />{{ i18n.t('deckAddLegend') }}</Button>
    </template>
    <template v-if="slide.layout === 'formula' || slide.layout === 'table'">
      <DeckTextField v-model="slide.note" :label="i18n.t('deckNote')" :max="deckLimits.paragraphChars" path="note" :rows="2" />
    </template>
    <template v-if="slide.layout === 'example'">
      <DeckTextField v-model="slide.problem" :label="i18n.t('deckProblem')" :max="deckLimits.paragraphChars" path="problem" :rows="3" />
      <DeckTextList v-model="slide.steps" :label="i18n.t('deckStep')" :add-label="i18n.t('deckAddStep')" path="steps" :min="2" :limit="deckLimits.exampleSteps" :max="deckLimits.stepChars"
        @removed="removeFocus(slide, 'step', $event)" />
      <DeckTextField v-model="slide.check" :label="i18n.t('deckCheck')" :max="deckLimits.paragraphChars" path="check" :rows="3" />
    </template>
    <template v-if="slide.layout === 'compare'">
      <fieldset v-for="(column, index) in slide.columns" :key="index" class="grid gap-3 rounded-lg border p-3">
        <legend class="px-1 text-sm font-semibold">{{ i18n.t('deckNumbered', { label: i18n.t('deckColumn'), n: index + 1 }) }}</legend>
        <DeckTextField v-model="column.heading" :label="i18n.t('deckHeading')" :max="deckLimits.titleChars" :path="`columns.${index}.heading`" />
        <DeckTextList v-model="column.points" :label="i18n.t('deckPoint')" :add-label="i18n.t('deckAddPoint')" :path="`columns.${index}.points`" :limit="deckLimits.columnPoints" :max="deckLimits.pointChars" />
      </fieldset>
    </template>
    <DeckTableFields v-if="slide.layout === 'table'" :slide="slide" />
    <DeckVisualFields v-if="slide.layout === 'concept' || slide.layout === 'example' || slide.layout === 'visual'"
      :model-value="slide.visual" :optional="slide.layout !== 'visual'" :lecture-id="lectureId" :materials="documentMaterials" :duration="duration"
      @update:model-value="setVisual" @busy="emit('busy', $event)" />
    <DeckTextField v-if="slide.layout === 'visual'" v-model="slide.caption" :label="i18n.t('deckCaption')" :max="deckLimits.captionChars" path="caption" :rows="2" />
    <template v-if="slide.layout === 'quiz'">
      <Button type="button" variant="outline" class="justify-self-start" @click="pickingQuiz = true">
        {{ i18n.t(slide.question.id ? 'lectureChangeQuestion' : 'lectureAddQuiz') }}
      </Button>
      <p v-if="slide.question.id" class="wrap-anywhere text-sm text-muted-foreground" v-bind="i18n.content">{{ bank.stem(slide.question) || slide.question.id }}</p>
      <DeckErrors path="question" />
      <DeckErrors path="question.slug" />
      <DeckErrors path="question.id" />
      <LectureQuizPicker v-model:open="pickingQuiz" :bank="bank" :banks="banks"
        :current="slide.question.id ? slide.question : undefined" @select="chooseQuestion" />
    </template>
    <DeckBeatFields :slide="slide" />
    <fieldset class="grid gap-2 rounded-lg border p-3">
      <legend class="px-1 text-sm font-semibold">{{ i18n.t('deckSources') }}</legend>
      <p v-if="!sources.length" class="text-sm text-muted-foreground">{{ i18n.t('deckNoSources') }}</p>
      <Field v-for="(source, index) in sources" :key="referenceKey(source.reference)" orientation="horizontal" class="items-start gap-2">
        <Checkbox :id="`${id}-source-${index}`" :model-value="selected.has(referenceKey(source.reference))"
          :disabled="!selected.has(referenceKey(source.reference)) && slide.sources.length >= deckLimits.sources"
          @update:model-value="toggleSource(source.reference, $event === true)" />
        <FieldLabel :for="`${id}-source-${index}`" class="font-normal" v-bind="i18n.content">{{ source.label }}</FieldLabel>
      </Field>
      <DeckErrors path="sources" />
    </fieldset>
  </div>
</template>
