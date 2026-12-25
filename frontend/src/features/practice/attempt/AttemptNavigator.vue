<script setup lang="ts">
import { computed } from 'vue'
import { Check, Circle, X } from '@lucide/vue'
import type { SavedAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { answerStates, type AnswerState } from './answerStates'

/** Every question of an attempt by its number and how it stands, which the learner opens in any order. */
const props = defineProps<{ attempt: SavedAttempt; disabled: boolean }>()
const emit = defineEmits<{ move: [position: number] }>()
const i18n = useI18nStore()
const states = computed(() => answerStates(props.attempt))
const marks = {
  open: { icon: Circle, class: 'text-muted-foreground', label: 'examUnanswered', named: 'examNavUnanswered' },
  answered: { icon: Check, class: '', label: 'examAnswered', named: 'examNavAnswered' },
  right: { icon: Check, class: 'text-primary', label: 'practiceCorrect', named: 'practiceNavRight' },
  wrong: { icon: X, class: 'text-destructive', label: 'practiceIncorrect', named: 'practiceNavWrong' },
} as const satisfies Record<AnswerState, { icon: unknown; class: string; label: TextKey; named: TextKey }>
/** What the marks mean, for those the attempt has. */
const legend = computed(() => (Object.keys(marks) as AnswerState[]).filter(state => states.value.includes(state)))
</script>

<template>
  <nav :aria-label="i18n.t('examNavigator')" class="space-y-3">
    <ul class="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
      <li v-for="(state, index) in states" :key="index">
        <Button :variant="index === attempt.position ? 'secondary' : 'outline'" size="sm" type="button"
          class="h-11 w-full gap-0.5 px-0.5 tabular-nums" :class="{ 'border-2 border-foreground font-bold': index === attempt.position }"
          :aria-current="index === attempt.position ? 'step' : undefined" :aria-label="i18n.t(marks[state].named, { n: index + 1 })"
          :disabled="disabled" @click="emit('move', index)">
          {{ i18n.n(index + 1) }}
          <component :is="marks[state].icon" :class="[marks[state].class, state === 'open' ? 'size-2.5!' : 'size-3!']" aria-hidden="true" />
        </Button>
      </li>
    </ul>
    <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span v-for="state in legend" :key="state" class="inline-flex items-center gap-1"><component :is="marks[state].icon" class="size-3.5" :class="marks[state].class" aria-hidden="true" />{{ i18n.t(marks[state].label) }}</span>
    </div>
  </nav>
</template>
