<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { CircleCheck, CircleX, Lightbulb } from '@lucide/vue'
import { cn } from 'cn'
import { itemLimits, optionLetters, responseText, solutionText, type Item, type ItemResponse, type LearnerQuestion } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/text/MarkdownText.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardHeader } from '@/ui/components/card'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { interactionLabel } from './itemLabels'

/**
 * A question of a practice set or exam, for answering and for review: its prompt, image and interaction (options to
 * choose, blanks to type into, or a written answer), with a hint the learner may open before answering. In practice the
 * learner chooses, then checks. Once a verdict shows, it says right or wrong and, when the learner may see the key
 * (`verdict.key`), the correct answer, each chosen option's feedback, the explanation and the tutor's feedback on a written
 * answer; staff previews pass the key with no grade. In an exam every choice is saved as it is made, and typed answers with
 * Save.
 */
export interface QuestionVerdict { correct: boolean | null; key: Item | null; aiFeedback?: string }

const props = defineProps<{
  question: LearnerQuestion
  questionNumber?: number
  exam?: boolean
  /** The learner's saved answer, null until they give one. */
  response: ItemResponse | null
  /** The verdict once it shows; the question then no longer accepts answers. */
  verdict: QuestionVerdict | null
  locked?: boolean
  /** Where the question's image is served for this viewer; the image's description is its alternative text. */
  imageSrc?: string
}>()

/** `submit` gives an answer; `draft` reports a typed answer not yet submitted, so it can outlive the card. */
const emit = defineEmits<{ submit: [response: ItemResponse]; draft: [response: ItemResponse | null] }>()

type OptionState = 'idle' | 'selected' | 'correct' | 'wrong'
const optionClass: Record<OptionState, string> = {
  idle: 'border-border',
  selected: 'border-primary bg-primary/10 data-[state=on]:bg-primary/10',
  correct: 'border-primary bg-primary/10 data-[state=on]:bg-primary/10',
  wrong: 'border-destructive bg-destructive/10 data-[state=on]:bg-destructive/10',
}
const letterClass: Record<OptionState, string> = {
  idle: 'bg-muted text-muted-foreground',
  selected: 'bg-primary text-primary-foreground',
  correct: 'bg-primary text-primary-foreground',
  wrong: 'bg-destructive text-destructive-foreground',
}

const i18n = useI18nStore()
const id = useId()
// Questions, keys and feedback are site content, written in the content language.
const content = computed(() => i18n.content)
const interaction = computed(() => props.question.item.interaction)
const shown = computed(() => props.verdict !== null)
const interactive = computed(() => !shown.value && !props.locked)
const hint = ref(false)

/** The answer being written, from the saved one: options chosen, each blank's value, or the written text. */
const selected = ref<string[]>([])
const values = ref<string[]>([])
const text = ref('')
watch(() => [props.question.id, props.response] as const, ([, response]) => {
  const blanks = interaction.value.kind === 'textEntry' ? interaction.value.blanks : 0
  selected.value = response?.kind === 'choice' ? [...response.selected] : []
  values.value = Array.from({ length: blanks }, (_, index) => response?.kind === 'textEntry' ? response.values[index] ?? '' : '')
  text.value = response?.kind === 'extendedText' ? response.text : ''
}, { immediate: true })

const key = computed(() => props.verdict?.key ?? null)
const keyOptions = computed(() => key.value?.interaction.kind === 'choice' ? key.value.interaction.options : [])
const chosenFeedback = computed(() => keyOptions.value.flatMap(option => selected.value.includes(option.id) && option.feedback ? [option.feedback] : []))
const typed = computed((): ItemResponse | null => {
  if (interaction.value.kind === 'textEntry') return values.value.some(value => value.trim()) ? { kind: 'textEntry', values: values.value } : null
  if (interaction.value.kind === 'extendedText') return text.value.trim() ? { kind: 'extendedText', text: text.value } : null
  return null
})
/** The verdict's colour. It rises into place as an answer is checked, and is simply there in a review. */
const tone = computed(() => [props.verdict?.correct === null ? 'bg-muted' : props.verdict?.correct ? 'bg-primary/10' : 'bg-destructive/10', !props.exam && 'animate-in fade-in slide-in-from-bottom-2 duration-200 ease-out-strong'])
const learnerAnswer = computed(() => props.response && responseText(props.question.item, props.response))
function state(option: string): OptionState {
  const chosen = selected.value.includes(option)
  if (!shown.value) return chosen ? 'selected' : 'idle'
  const keyed = keyOptions.value.find(entry => entry.id === option)
  if (keyed) return keyed.correct ? 'correct' : chosen ? 'wrong' : 'idle'
  if (!chosen || props.verdict?.correct === null) return chosen ? 'selected' : 'idle'
  return props.verdict?.correct ? 'correct' : 'wrong'
}

/** Takes the options picked. In an exam each pick is saved, and an answer is replaced but never taken back. */
function choose(value: unknown) {
  const picked = [value].flat().filter((option): option is string => typeof option === 'string' && option !== '')
  if (!interactive.value || (props.exam && !picked.length)) return
  selected.value = picked
  if (props.exam) emit('submit', { kind: 'choice', selected: picked })
}

function checkChoice() {
  if (interactive.value && !props.exam && selected.value.length) emit('submit', { kind: 'choice', selected: selected.value })
}

function submitTyped() {
  if (interactive.value && typed.value) emit('submit', typed.value)
}
</script>

<template>
  <Card>
    <CardHeader class="flex flex-row flex-wrap items-center gap-2">
      <Badge v-if="questionNumber !== undefined" variant="secondary" class="tabular-nums">{{ questionNumber }}</Badge>
      <Badge variant="outline">{{ i18n.t(interactionLabel(question.item)) }}</Badge>
      <slot name="actions" />
    </CardHeader>
    <CardContent class="space-y-5">
      <MarkdownText :text="question.item.prompt" class="text-lg font-medium" v-bind="content" />
      <figure v-if="question.image && imageSrc" class="space-y-1">
        <img :src="imageSrc" :alt="question.image.description" loading="lazy" decoding="async"
          class="max-h-[28rem] w-auto max-w-full rounded-lg border bg-figure-backdrop object-contain" v-bind="content">
      </figure>

      <div v-if="interaction.kind === 'choice'" class="space-y-2.5">
        <!-- One group the arrow keys move through, as a lesson's question has. A save under way must not take the focus away. -->
        <ToggleGroup :type="interaction.multiple ? 'multiple' : 'single'" orientation="vertical" :spacing="2" class="grid w-full" :model-value="interaction.multiple ? selected : selected[0] ?? ''"
          :disabled="shown || (!exam && !interactive)" :aria-label="i18n.t('lessonOptions')" @update:model-value="choose">
          <ToggleGroupItem v-for="(option, index) in interaction.options" :key="option.id" :value="option.id"
            :class="cn('h-auto min-h-14 w-full justify-start gap-3.5 rounded-xl border-2 p-3 text-start whitespace-normal text-foreground disabled:opacity-100 data-[state=on]:text-foreground', optionClass[state(option.id)])">
            <span :class="cn('flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold', letterClass[state(option.id)])">
              {{ optionLetters[index] }}
            </span>
            <MarkdownText inline :text="option.text" class="flex-1 text-sm font-medium" v-bind="content" />
            <CircleCheck v-if="shown && state(option.id) === 'correct'" class="size-5 shrink-0 text-primary" aria-hidden="true" />
            <CircleX v-else-if="state(option.id) === 'wrong'" class="size-5 shrink-0 text-destructive" aria-hidden="true" />
          </ToggleGroupItem>
        </ToggleGroup>
        <Button v-if="!exam && !shown" size="lg" class="mt-1.5 max-sm:w-full" :disabled="!interactive || !selected.length" @click="checkChoice">{{ i18n.t('practiceCheck') }}</Button>
      </div>

      <form v-else-if="!shown" class="space-y-2" @submit.prevent="submitTyped">
        <template v-if="interaction.kind === 'textEntry'">
          <div v-for="(_, index) in values" :key="index" class="space-y-1">
            <label v-if="values.length > 1" :for="`${id}-blank-${index}`" class="text-xs font-medium text-muted-foreground">
              {{ i18n.t('practiceBlank', { n: index + 1 }) }}
            </label>
            <Input :id="`${id}-blank-${index}`" v-model="values[index]" v-bind="content" @update:model-value="emit('draft', typed)"
              :aria-label="values.length > 1 ? undefined : i18n.t('practiceInputAnswer')" :placeholder="i18n.t('practiceInputAnswer')"
              :disabled="!exam && !interactive" :readonly="exam && !interactive" :maxlength="itemLimits.responseChars" />
          </div>
        </template>
        <Textarea v-else v-model="text" class="min-h-25" v-bind="content" @update:model-value="emit('draft', typed)" :aria-label="i18n.t('practiceInputAnswer')" :placeholder="i18n.t('practiceInputAnswer')"
          :disabled="!exam && !interactive" :readonly="exam && !interactive" />
        <Button type="submit" class="w-full" :disabled="!interactive || !typed">
          {{ i18n.t(exam ? 'examSaveAnswer' : interaction.kind === 'extendedText' ? 'practiceAiJudge' : 'practiceCheck') }}
        </Button>
        <p v-if="!exam" class="text-center text-xs text-muted-foreground">
          <template v-if="interaction.kind === 'extendedText'">{{ i18n.t('practiceAiJudgeHint') }} · {{ i18n.t('workspaceShortAnswerData') }}</template>
          <template v-else>{{ i18n.t('practiceSubmitAutoHint') }}</template>
        </p>
      </form>

      <div v-if="question.item.hint && interactive" class="space-y-2">
        <Button v-if="!hint" variant="ghost" size="sm" type="button" @click="hint = true">
          <Lightbulb aria-hidden="true" />{{ i18n.t('lessonShowHint') }}
        </Button>
        <MarkdownText v-else :text="question.item.hint" class="text-sm text-muted-foreground" v-bind="content" />
      </div>

      <div v-if="verdict" class="space-y-3 rounded-xl p-4 text-sm" :class="tone">
      <p v-if="verdict.correct !== null" role="status" :class="cn('flex items-center gap-2 text-base font-semibold', verdict.correct ? 'text-primary' : 'text-destructive')">
        <component :is="verdict.correct ? CircleCheck : CircleX" class="size-5" aria-hidden="true" />{{ i18n.t(verdict.correct ? 'practiceCorrect' : 'practiceIncorrect') }}
      </p>
      <slot name="after-verdict" />
      <dl class="space-y-3 empty:hidden">
        <div v-if="exam || interaction.kind !== 'choice'">
          <dt class="text-xs font-medium text-foreground/80">{{ i18n.t('practiceReviewYourAnswer') }}</dt>
          <dd :class="verdict.correct === null ? '' : verdict.correct ? 'text-primary' : 'text-destructive'">
            <MarkdownText v-if="learnerAnswer" :text="learnerAnswer" v-bind="content" />
            <span v-else>{{ i18n.t('practiceUnanswered') }}</span>
          </dd>
        </div>
        <template v-if="key">
          <div v-if="interaction.kind !== 'choice' || verdict.correct !== true">
            <dt class="text-xs font-medium text-foreground/80">{{ i18n.t('practiceReviewCorrectAnswer') }}</dt>
            <dd class="font-medium"><MarkdownText :text="solutionText(key)" v-bind="content" /></dd>
          </div>
          <div v-if="chosenFeedback.length">
            <dt class="text-xs font-medium text-foreground/80">{{ i18n.t('practiceFeedback') }}</dt>
            <dd class="space-y-1"><MarkdownText v-for="feedback in chosenFeedback" :key="feedback" :text="feedback" v-bind="content" /></dd>
          </div>
          <div v-if="key.explanation">
            <dt class="text-xs font-medium text-foreground/80">{{ i18n.t('practiceReviewExplanation') }}</dt>
            <dd><MarkdownText :text="key.explanation" v-bind="content" /></dd>
          </div>
          <div v-if="verdict.aiFeedback">
            <dt class="text-xs font-medium text-foreground/80">{{ i18n.t('practiceAiFeedback') }}</dt>
            <dd><MarkdownText :text="verdict.aiFeedback" v-bind="content" /></dd>
          </div>
        </template>
      </dl>
      <p v-if="!key" class="text-xs text-muted-foreground">{{ i18n.t('practiceAnswersHidden') }}</p>
      </div>
    </CardContent>
  </Card>
</template>
