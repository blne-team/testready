<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Check, Lightbulb, X } from '@lucide/vue'
import { itemLimits, responseText, type ItemResponse, type ItemView } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { revealOnPage } from '../lesson/reveal'
import { useLessonQuestions } from '../lesson/useLessonPlayback'
import { useLessonMacros } from './lessonMath'

/**
 * A question on a lesson's board: one item, answered through the lesson's playback, which has the Worker grade it. A
 * choose-one is checked as soon as an option is picked; choose-several, blanks and a written answer when the learner
 * asks. Each answer shows whether it is right and what the lesson says to it. Once the lesson has moved past it, it
 * shows only its question and the learner's right answer, as a teacher leaves it on the board. While the lesson waits on
 * it, it says so itself, where the learner is looking. The options are one group the arrow keys move through, and Enter
 * or Space picks one. `parts` marks tagged parts of its prompt's formulas. What it says to an answer, and the hint, come
 * into view where its page scrolls.
 */
const props = defineProps<{ id: string; item: ItemView; parts?: Readonly<Record<string, string>> }>()
const i18n = useI18nStore()
/** The longest written answer the account's model grades, its quota. */
const session = useHostedSession()
const macros = useLessonMacros()
const playback = useLessonQuestions()
const interaction = computed(() => props.item.interaction)
const answer = computed(() => playback.answers.value[props.id])
const correct = computed(() => !!answer.value?.correct)
const settled = computed(() => playback.settled.value.includes(props.id))
const asking = computed(() => playback.asking.value === props.id && !correct.value)
const checking = computed(() => playback.checking.value === props.id)
const locked = computed(() => correct.value || !!playback.checking.value)
const hint = ref(false)
const card = useTemplateRef<HTMLElement>('card')
/** The question as far as its foot, where an answer's verdict and feedback and the hint appear. */
const revealFoot = () => nextTick(() => { if (card.value) revealOnPage(card.value, 'end') })
watch([answer, () => playback.checkFailed.value === props.id, hint], revealFoot)

/** The answer being written, from the latest one: options picked, each blank's value, or the written text. */
const picked = ref<string[]>([])
const values = ref<string[]>([])
const text = ref('')
watch(() => answer.value?.response, response => {
  picked.value = response?.kind === 'choice' ? [...response.selected] : []
  values.value = Array.from({ length: interaction.value.kind === 'textEntry' ? interaction.value.blanks : 0 },
    (_, index) => response?.kind === 'textEntry' ? response.values[index] ?? '' : '')
  text.value = response?.kind === 'extendedText' ? response.text : ''
}, { immediate: true })

/** The learner's right answer as the settled question shows it: each option chosen, as the options read, or what they typed. */
const settledAnswer = computed(() => {
  const response = answer.value?.response
  if (!response) return []
  if (response.kind === 'choice' && interaction.value.kind === 'choice') {
    return interaction.value.options.flatMap(option => response.selected.includes(option.id) ? [option.text] : [])
  }
  return [responseText(props.item, response)]
})

/** Whether the options picked are the ones the latest answer gave, so its verdict still describes them. */
const judged = computed(() => answer.value?.response.kind === 'choice' && answer.value.response.selected.join() === [...picked.value].sort().join())
const typed = computed((): ItemResponse | null => {
  if (interaction.value.kind === 'textEntry') return values.value.some(value => value.trim()) ? { kind: 'textEntry', values: values.value } : null
  if (interaction.value.kind === 'extendedText') return text.value.trim() ? { kind: 'extendedText', text: text.value } : null
  return picked.value.length ? { kind: 'choice', selected: picked.value } : null
})

function check() {
  if (typed.value && !locked.value) void playback.answer(props.id, typed.value)
}

/** A choose-one is checked as soon as an option is picked; choose-several keeps what is picked. */
function pick(value: unknown) {
  if (locked.value || interaction.value.kind !== 'choice') return
  picked.value = (Array.isArray(value) ? value : [value]).filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  if (!interaction.value.multiple && picked.value.length) check()
}

/** How a picked option shows its verdict: right once the answer is right, wrong for a wrong single pick. */
function state(option: string) {
  if (!picked.value.includes(option)) return undefined
  if (!judged.value) return 'picked'
  if (correct.value) return 'right'
  return interaction.value.kind === 'choice' && !interaction.value.multiple ? 'wrong' : 'picked'
}
</script>

<template>
  <div v-if="settled && answer" class="grid gap-[0.3em] rounded-lg border border-dashed border-board-green/60 px-[0.9em] py-[0.6em]">
    <MarkdownText class="text-board-muted" :macros="macros" :parts="parts" :text="item.prompt" />
    <div v-for="(line, index) in settledAnswer" :key="index" class="flex items-start gap-[0.5em] font-semibold text-board-green">
      <Check class="mt-[0.2em] size-[1.1em] shrink-0" aria-hidden="true" />
      <MarkdownText :macros="macros" :text="line" />
    </div>
  </div>
  <div v-else ref="card" class="lesson-question grid gap-[0.6em] rounded-lg border bg-board-panel p-[0.9em]" :class="asking ? 'border-board-accent' : 'border-board-line'">
    <MarkdownText class="font-semibold" :macros="macros" :parts="parts" :text="item.prompt" />
    <p v-if="asking" class="text-[0.85em] font-medium text-board-accent" role="status">{{ i18n.t('lessonWaiting') }}</p>
    <ToggleGroup v-if="interaction.kind === 'choice'" :type="interaction.multiple ? 'multiple' : 'single'" orientation="vertical" :spacing="1"
      class="grid w-full gap-[0.45em]" :model-value="interaction.multiple ? picked : picked[0] ?? ''" :disabled="locked"
      :aria-label="i18n.t('lessonOptions')" @update:model-value="pick">
      <ToggleGroupItem v-for="option in interaction.options" :key="option.id" :value="option.id"
        class="h-auto min-h-11 w-full justify-start gap-[0.6em] rounded-md border px-[0.8em] py-[0.45em] text-start text-[1em] font-normal whitespace-normal text-board-foreground transition-colors disabled:opacity-100 data-[state=on]:text-board-foreground"
        :class="state(option.id) === 'right' ? 'border-board-green bg-board-green/15 data-[state=on]:bg-board-green/15' : state(option.id) === 'wrong' ? 'border-board-red bg-board-red/10 data-[state=on]:bg-board-red/10'
          : state(option.id) === 'picked' ? 'border-board-accent bg-board-accent/10 data-[state=on]:bg-board-accent/10' : 'border-board-line hover:bg-board-foreground/5 hover:text-board-foreground'">
        <Check v-if="state(option.id) === 'right'" class="size-[1.1em] shrink-0 text-board-green" aria-hidden="true" />
        <X v-else-if="state(option.id) === 'wrong'" class="size-[1.1em] shrink-0 text-board-red" aria-hidden="true" />
        <MarkdownText inline :macros="macros" :text="option.text" />
      </ToggleGroupItem>
    </ToggleGroup>
    <form v-else class="grid gap-[0.45em]" @submit.prevent="check">
      <template v-if="interaction.kind === 'textEntry'">
        <Input v-for="(_, index) in values" :key="index" v-model="values[index]" :disabled="locked" :maxlength="itemLimits.responseChars"
          class="min-h-11 border-board-line bg-board text-[1em] text-board-foreground"
          :aria-label="values.length > 1 ? i18n.t('practiceBlank', { n: index + 1 }) : i18n.t('practiceInputAnswer')"
          :placeholder="values.length > 1 ? i18n.t('practiceBlank', { n: index + 1 }) : i18n.t('practiceInputAnswer')" />
      </template>
      <Textarea v-else v-model="text" :disabled="locked" :maxlength="session.answerChars" class="min-h-24 border-board-line bg-board text-[1em] text-board-foreground"
        :aria-label="i18n.t('practiceInputAnswer')" :placeholder="i18n.t('practiceInputAnswer')" />
    </form>
    <div class="flex flex-wrap gap-2">
      <button v-if="(interaction.kind !== 'choice' || interaction.multiple) && !correct" type="button" :disabled="!typed || locked"
        class="min-h-11 rounded-md bg-board-accent px-[0.9em] font-semibold text-board disabled:opacity-50" @click="check">
        {{ i18n.t(checking ? 'lessonChecking' : 'lessonCheckAnswer') }}
      </button>
      <button v-if="item.hint && !correct && !hint" type="button"
        class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-[0.6em] text-board-muted underline-offset-2 hover:underline" @click="hint = true">
        <Lightbulb class="size-[1em]" aria-hidden="true" />{{ i18n.t('lessonShowHint') }}
      </button>
    </div>
    <MarkdownText v-if="hint && item.hint && !correct" class="text-board-muted" :macros="macros" :text="item.hint" />
    <div aria-live="polite" class="grid gap-[0.35em]">
      <p v-if="playback.checkFailed.value === id" class="font-semibold text-board-red">{{ i18n.t('lessonCheckFailed') }}</p>
      <template v-else-if="answer && (interaction.kind !== 'choice' || judged || correct)">
        <p class="font-semibold" :class="correct ? 'text-board-green' : 'text-board-red'">{{ i18n.t(correct ? 'lessonCorrect' : 'lessonNotYet') }}</p>
        <MarkdownText v-for="feedback in answer.feedback" :key="feedback" :macros="macros" :text="feedback" />
      </template>
    </div>
  </div>
</template>
