<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, CircleX } from '@lucide/vue'
import { cn } from 'cn'
import { QuestionType, trueFalseOption, type Locale, type Question } from '@testready/shared'
import { localeDirection } from '@/i18n/messages'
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
  questionNumber: number
  /** The learner's option letters or typed answer. */
  userAnswer: string | null
  /** The grade of the learner's answer; null when there is none, as in a staff preview. */
  isCorrect: boolean | null
  /** Shows the answer key, analysis and feedback; the question no longer accepts input. */
  submitted: boolean
  locked?: boolean
  answerMaxLength?: number
  aiFeedback?: string
  /** The language the question is written in, when it can differ from the interface. */
  locale?: Locale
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
const letters = 'ABCDEFGH'
const isChoice = computed(() => props.question.type !== QuestionType.FillBlank && props.question.type !== QuestionType.ShortAnswer)
const choices = computed(() => props.question.type === QuestionType.TrueFalse
  ? [{ letter: 'A', text: i18n.t('workspaceTrue') }, { letter: 'B', text: i18n.t('workspaceFalse') }]
  : props.question.options.map((text, index) => ({ letter: letters[index]!, text })))
const key = computed(() => new Set(props.question.type === QuestionType.TrueFalse
  ? props.question.answer ? [trueFalseOption(props.question.answer)] : []
  : props.question.answer.split('')))
const selected = computed(() => new Set(isChoice.value ? props.userAnswer?.split('') : []))
const content = computed(() => props.locale ? { lang: props.locale, dir: localeDirection(props.locale) } : {})
const interactive = computed(() => !props.submitted && !props.locked)
const answerText = computed(() => isChoice.value
  ? choices.value.filter(choice => key.value.has(choice.letter)).map(choice => props.question.type === QuestionType.TrueFalse ? choice.text : choice.letter).join(', ')
  : props.question.answer)

function state(letter: string): OptionState {
  if (!props.submitted) return selected.value.has(letter) ? 'selected' : 'idle'
  if (key.value.has(letter)) return 'correct'
  return selected.value.has(letter) ? 'wrong' : 'idle'
}

function choose(letter: string) {
  if (!interactive.value) return
  if (props.question.type !== QuestionType.MultiChoice) {
    emit('submit', letter)
    return
  }
  const next = new Set(selected.value)
  if (!next.delete(letter)) next.add(letter)
  emit('select', [...next].sort().join('') || null)
}

function submitText() {
  if (interactive.value && props.userAnswer) emit('submit', props.userAnswer)
}
</script>

<template>
  <Card>
    <CardHeader class="flex flex-row flex-wrap items-center gap-2">
      <Badge variant="secondary" class="tabular-nums">{{ questionNumber }}</Badge>
      <Badge variant="outline">{{ i18n.t(questionTypeLabels[question.type]) }}</Badge>
      <p v-if="submitted && isCorrect !== null" role="status"
        :class="cn('ms-auto flex items-center gap-1.5 text-sm font-semibold', isCorrect ? 'text-primary' : 'text-destructive')">
        <component :is="isCorrect ? CircleCheck : CircleX" class="size-5" aria-hidden="true" />
        {{ i18n.t(isCorrect ? 'practiceCorrect' : 'practiceIncorrect') }}
      </p>
    </CardHeader>
    <CardContent class="space-y-5">
      <MarkdownText :text="question.stem" class="text-base" v-bind="content" />

      <div v-if="isChoice" class="space-y-2.5">
        <button v-for="choice in choices" :key="choice.letter" type="button" :disabled="!interactive"
          :aria-pressed="question.type === QuestionType.MultiChoice ? selected.has(choice.letter) : undefined"
          :class="cn('flex w-full items-center gap-3.5 rounded-xl border p-3.5 text-start transition-colors enabled:hover:bg-accent', optionClass[state(choice.letter)])"
          @click="choose(choice.letter)">
          <span :class="cn('flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold', letterClass[state(choice.letter)])">
            {{ choice.letter }}
          </span>
          <MarkdownText inline :text="choice.text" class="flex-1 text-sm font-medium" v-bind="question.type === QuestionType.TrueFalse ? {} : content" />
          <CircleCheck v-if="state(choice.letter) === 'correct'" class="size-5 shrink-0 text-primary" aria-hidden="true" />
          <CircleX v-else-if="state(choice.letter) === 'wrong'" class="size-5 shrink-0 text-destructive" aria-hidden="true" />
        </button>
        <Button v-if="question.type === QuestionType.MultiChoice && interactive" class="w-full" :disabled="!selected.size"
          @click="submitText">
          {{ i18n.t('practiceConfirmAnswer') }}
        </Button>
        <p v-else-if="interactive" class="text-center text-xs text-muted-foreground">{{ i18n.t('practiceClickToSubmit') }}</p>
      </div>

      <form v-else-if="!submitted" class="space-y-2" @submit.prevent="submitText">
        <Textarea v-if="question.type === QuestionType.ShortAnswer" class="min-h-25" :model-value="userAnswer ?? ''"
          :aria-label="i18n.t('practiceInputAnswer')" :placeholder="i18n.t('practiceInputAnswer')" :disabled="!interactive"
          :maxlength="answerMaxLength" @update:model-value="emit('select', String($event) || null)" />
        <Input v-else :model-value="userAnswer ?? ''" :aria-label="i18n.t('practiceInputAnswerShort')"
          :placeholder="i18n.t('practiceInputAnswerShort')" :disabled="!interactive" :maxlength="answerMaxLength"
          @update:model-value="emit('select', String($event) || null)" />
        <Button type="submit" class="w-full" :disabled="!interactive || !userAnswer">
          {{ i18n.t(question.type === QuestionType.ShortAnswer ? 'practiceAiJudge' : 'practiceSubmitAuto') }}
        </Button>
        <p class="text-center text-xs text-muted-foreground">
          <template v-if="question.type === QuestionType.ShortAnswer">{{ i18n.t('practiceAiJudgeHint') }} · {{ i18n.t('workspaceShortAnswerData') }}</template>
          <template v-else>{{ i18n.t('practiceSubmitAutoHint') }}</template>
        </p>
      </form>

      <dl v-if="submitted" class="space-y-3 rounded-xl bg-muted p-3 text-sm">
        <div v-if="!isChoice && isCorrect !== null">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewYourAnswer') }}</dt>
          <dd :class="isCorrect ? 'text-primary' : 'text-destructive'">{{ userAnswer || i18n.t('practiceUnanswered') }}</dd>
        </div>
        <div v-if="answerText && (!isChoice || isCorrect !== true)">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewCorrectAnswer') }}</dt>
          <dd class="font-medium text-primary"><MarkdownText inline :text="answerText" v-bind="isChoice ? {} : content" /></dd>
        </div>
        <div v-if="question.analysis">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceReviewAnalysis') }}</dt>
          <dd><MarkdownText :text="question.analysis" v-bind="content" /></dd>
        </div>
        <div v-if="aiFeedback">
          <dt class="text-xs font-medium text-muted-foreground">{{ i18n.t('practiceAiFeedback') }}</dt>
          <dd><MarkdownText :text="aiFeedback" /></dd>
        </div>
      </dl>
    </CardContent>
  </Card>
</template>
