<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, CircleX } from '@lucide/vue'
import { cn } from 'cn'
import { optionLetters, QuestionType, trueFalseOption, type Question } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardHeader } from '@/ui/components/card'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { questionTypeLabels } from './questionTypes'

const props = defineProps<{
  question: Question
  questionNumber?: number
  showReference?: boolean
  /** Timed answers save without showing a grade, and review always names the learner's answer. */
  exam?: boolean
  /** The learner's option letters or typed answer. */
  userAnswer: string | null
  /** The grade of the learner's answer; null when there is none, as in a staff preview. */
  isCorrect: boolean | null
  /** Shows the answer key, analysis and feedback; the question no longer accepts input. */
  submitted: boolean
  locked?: boolean
  answerMaxLength?: number
  aiFeedback?: string
  /** Where the question's image is served for this viewer; the image's description is its alternative text. */
  imageSrc?: string
  /**
   * On a lecture slide the card drops its frame, and on a slide page at its design size (the `slide-page` container) it
   * sizes its text and controls in ems, so it follows the slide's type scale.
   */
  slide?: boolean
}>()

const emit = defineEmits<{ select: [answer: string | null]; submit: [answer: string] }>()

type OptionState = 'idle' | 'selected' | 'correct' | 'wrong'
const optionClass: Record<OptionState, string> = {
  idle: 'border-border',
  selected: 'border-primary bg-primary/10',
  correct: 'border-primary bg-primary/10',
  wrong: 'border-destructive bg-destructive/10',
}
const letterClass: Record<OptionState, string> = {
  idle: 'bg-muted text-muted-foreground',
  selected: 'bg-primary text-primary-foreground',
  correct: 'bg-primary text-primary-foreground',
  wrong: 'bg-destructive text-destructive-foreground',
}

const i18n = useI18nStore()
const isChoice = computed(() => props.question.type !== QuestionType.FillBlank && props.question.type !== QuestionType.ShortAnswer)
const choices = computed(() => props.question.type === QuestionType.TrueFalse
  ? [{ letter: 'A', text: i18n.t('workspaceTrue') }, { letter: 'B', text: i18n.t('workspaceFalse') }]
  : props.question.options.map((text, index) => ({ letter: optionLetters[index]!, text })))
const key = computed(() => new Set(props.question.type === QuestionType.TrueFalse
  ? props.question.answer ? [trueFalseOption(props.question.answer)] : []
  : props.question.answer.split('')))
const selected = computed(() => new Set(isChoice.value ? props.userAnswer?.split('') : []))
// Questions, answer keys and grading feedback are site content, written in the content language.
const content = computed(() => i18n.content)
const interactive = computed(() => !props.submitted && !props.locked)
/** The reference answer as the learner reads it: each correct option with its letter, or the expected text. */
const choiceText = (letters: Set<string>) => choices.value.filter(choice => letters.has(choice.letter))
  .map(choice => props.question.type === QuestionType.TrueFalse ? choice.text : `${choice.letter}. ${choice.text}`).join(' · ')
const answerText = computed(() => isChoice.value ? choiceText(key.value) : props.question.answer)
const learnerAnswerText = computed(() => isChoice.value ? choiceText(selected.value) : props.userAnswer)
const canChoose = (letter: string) => interactive.value &&
  !(props.exam && props.question.type === QuestionType.MultiChoice && selected.value.size === 1 && selected.value.has(letter))

function state(letter: string): OptionState {
  if (!props.submitted) return selected.value.has(letter) ? 'selected' : 'idle'
  if (key.value.has(letter)) return 'correct'
  return selected.value.has(letter) ? 'wrong' : 'idle'
}

function choose(letter: string) {
  if (!canChoose(letter)) return
  if (props.question.type !== QuestionType.MultiChoice) {
    emit('submit', letter)
    return
  }
  const next = new Set(selected.value)
  if (!next.delete(letter)) next.add(letter)
  const answer = [...next].sort().join('')
  if (props.exam) emit('submit', answer)
  else emit('select', answer || null)
}

function submitText() {
  if (interactive.value && props.userAnswer?.trim()) emit('submit', props.userAnswer)
}
</script>

<template>
  <Card :class="slide && 'question-slide gap-3 rounded-none border-0 bg-transparent py-0 shadow-none'">
    <CardHeader class="question-header flex flex-row flex-wrap items-center gap-2" :class="slide && 'px-0'">
      <Badge v-if="questionNumber !== undefined" variant="secondary" class="question-badge tabular-nums">{{ questionNumber }}</Badge>
      <Badge variant="outline" class="question-badge">{{ i18n.t(questionTypeLabels[question.type]) }}</Badge>
      <p v-if="submitted && isCorrect !== null" role="status"
        :class="cn('question-grade ms-auto flex items-center gap-1.5 text-sm font-semibold', isCorrect ? 'text-primary' : 'text-destructive')">
        <component :is="isCorrect ? CircleCheck : CircleX" class="size-5" aria-hidden="true" />
        {{ i18n.t(isCorrect ? 'practiceCorrect' : 'practiceIncorrect') }}
      </p>
      <slot name="actions" />
    </CardHeader>
    <CardContent class="question-content space-y-5" :class="slide && 'px-0'">
      <MarkdownText :text="question.stem" class="question-stem text-base" v-bind="content" />
      <figure v-if="question.image && imageSrc" class="space-y-1">
        <img :src="imageSrc" :alt="question.image.description" loading="lazy" decoding="async"
          class="max-h-[28rem] w-auto max-w-full rounded-lg border bg-white object-contain" v-bind="content">
      </figure>

      <div v-if="isChoice" class="question-options space-y-2.5">
        <button v-for="choice in choices" :key="choice.letter" type="button" :disabled="submitted || (!exam && !interactive)"
          :aria-disabled="exam && !submitted ? !canChoose(choice.letter) : undefined"
          :aria-pressed="exam || question.type === QuestionType.MultiChoice ? selected.has(choice.letter) : undefined"
          :class="cn('question-option flex w-full items-center gap-3.5 rounded-xl border p-3.5 text-start transition-colors enabled:hover:bg-accent aria-disabled:cursor-default aria-disabled:hover:bg-transparent', optionClass[state(choice.letter)])"
          @click="choose(choice.letter)">
          <span :class="cn('question-letter flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold', letterClass[state(choice.letter)])">
            {{ choice.letter }}
          </span>
          <MarkdownText inline :text="choice.text" class="question-option-text flex-1 text-sm font-medium" v-bind="question.type === QuestionType.TrueFalse ? {} : content" />
          <CircleCheck v-if="state(choice.letter) === 'correct'" class="size-5 shrink-0 text-primary" aria-hidden="true" />
          <CircleX v-else-if="state(choice.letter) === 'wrong'" class="size-5 shrink-0 text-destructive" aria-hidden="true" />
        </button>
        <Button v-if="!exam && question.type === QuestionType.MultiChoice && interactive" class="question-action w-full" :disabled="!selected.size"
          @click="submitText">
          {{ i18n.t('practiceConfirmAnswer') }}
        </Button>
        <p v-else-if="!exam && interactive" class="question-hint text-center text-xs text-muted-foreground">{{ i18n.t('practiceClickToSubmit') }}</p>
      </div>

      <form v-else-if="!submitted" class="space-y-2" @submit.prevent="submitText">
        <Textarea v-if="question.type === QuestionType.ShortAnswer" class="question-input min-h-25" :model-value="userAnswer ?? ''"
          :aria-label="i18n.t('practiceInputAnswer')" :placeholder="i18n.t('practiceInputAnswer')" :disabled="!exam && !interactive" :readonly="exam && !interactive"
          :maxlength="answerMaxLength" @update:model-value="emit('select', String($event) || null)" />
        <Input v-else class="question-input" :model-value="userAnswer ?? ''" :aria-label="i18n.t('practiceInputAnswerShort')"
          :placeholder="i18n.t('practiceInputAnswerShort')" :disabled="!exam && !interactive" :readonly="exam && !interactive" :maxlength="answerMaxLength"
          @update:model-value="emit('select', String($event) || null)" />
        <Button type="submit" class="question-action w-full" :disabled="!interactive || !userAnswer?.trim()">
          {{ i18n.t(exam ? 'examSaveAnswer' : question.type === QuestionType.ShortAnswer ? 'practiceAiJudge' : 'practiceSubmitAuto') }}
        </Button>
        <p v-if="!exam" class="question-hint text-center text-xs text-muted-foreground">
          <template v-if="question.type === QuestionType.ShortAnswer">{{ i18n.t('practiceAiJudgeHint') }} · {{ i18n.t('workspaceShortAnswerData') }}</template>
          <template v-else>{{ i18n.t('practiceSubmitAutoHint') }}</template>
        </p>
      </form>

      <dl v-if="submitted" class="question-review space-y-3 rounded-xl bg-muted p-3 text-sm">
        <div v-if="exam || (!isChoice && isCorrect !== null)">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewYourAnswer') }}</dt>
          <dd :class="isCorrect ? 'text-primary' : 'text-destructive'">
            <MarkdownText v-if="exam && isChoice && learnerAnswerText" inline :text="learnerAnswerText"
              v-bind="question.type === QuestionType.TrueFalse ? {} : content" />
            <span v-else-if="learnerAnswerText" class="wrap-anywhere" v-bind="content">{{ learnerAnswerText }}</span>
            <span v-else>{{ i18n.t('practiceUnanswered') }}</span>
          </dd>
        </div>
        <div v-if="answerText && (showReference || !isChoice || isCorrect !== true)">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewCorrectAnswer') }}</dt>
          <dd class="font-medium text-primary"><MarkdownText inline :text="answerText" v-bind="question.type === QuestionType.TrueFalse ? {} : content" /></dd>
        </div>
        <div v-if="question.analysis">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewAnalysis') }}</dt>
          <dd><MarkdownText :text="question.analysis" v-bind="content" /></dd>
        </div>
        <div v-if="aiFeedback">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceAiFeedback') }}</dt>
          <dd><MarkdownText :text="aiFeedback" v-bind="content" /></dd>
        </div>
      </dl>
    </CardContent>
  </Card>
</template>

<style scoped>
/* On a slide page at its design size, the card follows the slide's body text: everything below is in ems of it. */
@container slide-page (width >= 600px) {
  .question-slide { gap: .45em; }
  .question-slide .question-badge { font-size: .5em; padding: .25em .8em; }
  .question-slide .question-grade { font-size: .62em; }
  .question-slide .question-header :deep(svg) { inline-size: 1.2em; block-size: 1.2em; }
  .question-slide .question-content { display: grid; gap: .6em; }
  .question-slide .question-content > * { margin: 0; }
  .question-slide .question-stem { font-size: 1.05em; line-height: 1.34; font-weight: 500; }
  .question-slide .question-options { display: grid; gap: .4em; }
  .question-slide .question-options > * { margin: 0; }
  .question-slide .question-option { gap: .6em; padding: .4em .65em; border-radius: .5em; }
  .question-slide .question-option-text { font-size: .9em; line-height: 1.3; }
  .question-slide .question-letter { font-size: .5em; inline-size: 3em; block-size: 3em; }
  .question-slide .question-option > svg { inline-size: .9em; block-size: .9em; }
  .question-slide .question-hint { margin: 0; font-size: .55em; }
  .question-slide .question-input { font-size: .8em; }
  .question-slide .question-action { font-size: .6em; block-size: 2.4em; padding-inline: 1.1em; border-radius: .6em; }
  .question-slide .question-review { font-size: .72em; padding: .8em 1em; }
  .question-slide .question-review dt { font-size: .8em; }
}
</style>
