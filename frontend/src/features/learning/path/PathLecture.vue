<script setup lang="ts">
import { computed } from 'vue'
import { Check, Clock, Lock } from '@lucide/vue'
import type { LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import LockedBadge from '@/ui/notices/LockedBadge.vue'
import { Badge } from '@/ui/components/badge'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/ui/components/item'
import LectureBoard from '../lectures/LectureBoard.vue'
import type { learnerOutline } from '../overview/outline'

/**
 * A lecture on the path: its place, its board, and where the learner is in it. An open one leads to its lesson, a locked one
 * says how to get it (`locked`), and one coming soon is only named.
 */
const props = defineProps<{
  lecture: ReturnType<typeof learnerOutline>['lectures'][number]
  number: number
  /** It is the one to study now. */
  here: boolean
  first: boolean
  last: boolean
  checkpoint?: LectureAttempt
  pictured: boolean
}>()
const emit = defineEmits<{ locked: [lecture: string] }>()
const i18n = useI18nStore()

const dot = computed(() => props.lecture.completed ? 'border-primary bg-primary text-primary-foreground' : props.here ? 'border-primary bg-background text-primary ring-4 ring-primary/15' : 'border-border bg-background text-muted-foreground')
const status = computed(() => {
  if (props.lecture.access !== 'open') return null
  return [
    i18n.t(props.lecture.completed ? 'lectureCompleted' : props.lecture.started ? 'lectureInProgress' : 'lectureNotStarted'),
    ...props.checkpoint ? [i18n.t('learningSyllabusCheckpointScore', { correct: props.checkpoint.correct, total: props.checkpoint.questionCount })] : [],
  ].join(' · ')
})
</script>

<template>
  <li class="flex gap-3">
    <!-- The path runs through the places, in the colour of what is behind the learner. -->
    <span class="flex shrink-0 flex-col items-center">
      <span class="w-0.5 flex-1" :class="first ? 'invisible' : lecture.completed || here ? 'bg-primary' : 'bg-border'" aria-hidden="true" />
      <span class="grid size-8 place-items-center rounded-full border-2 text-xs font-semibold tabular-nums" :class="dot" aria-hidden="true">
        <Check v-if="lecture.completed" class="size-4" />
        <Lock v-else-if="lecture.access === 'locked'" class="size-3.5" />
        <Clock v-else-if="lecture.access === 'upcoming'" class="size-3.5" />
        <template v-else>{{ i18n.n(number) }}</template>
      </span>
      <span class="w-0.5 flex-1" :class="last ? 'invisible' : lecture.completed ? 'bg-primary' : 'bg-border'" aria-hidden="true" />
    </span>
    <Item as-child size="sm" class="my-0.5 min-w-0 flex-1 flex-nowrap px-3 text-start" :class="lecture.access !== 'upcoming' && 'hover:bg-accent/50'">
      <component :is="lecture.access === 'open' ? 'RouterLink' : lecture.access === 'locked' ? 'button' : 'div'" :aria-current="here ? 'step' : undefined"
        v-bind="lecture.access === 'open' ? { to: { name: 'lecture', params: { learningId: lecture.learningId, lectureId: lecture.id } } } : lecture.access === 'locked' ? { type: 'button', onClick: () => emit('locked', lecture.id) } : {}">
        <LectureBoard v-if="pictured" class="w-32 shrink-0" :class="lecture.access !== 'open' && 'opacity-60'" :lecture="lecture.access === 'open' ? lecture.id : null" />
        <ItemContent class="min-w-0">
          <ItemTitle class="wrap-anywhere" :class="lecture.access === 'upcoming' && 'text-muted-foreground'"><ContentName>{{ lecture.title }}</ContentName></ItemTitle>
          <ItemDescription v-if="status" class="tabular-nums">{{ status }}</ItemDescription>
        </ItemContent>
        <ItemActions class="shrink-0">
          <Badge v-if="here" variant="secondary" class="max-sm:hidden">{{ i18n.t('pathHere') }}</Badge>
          <LockedBadge v-else-if="lecture.access === 'locked'" />
          <Badge v-else-if="lecture.access === 'upcoming'" variant="outline">{{ i18n.t('lectureComingSoon') }}</Badge>
        </ItemActions>
      </component>
    </Item>
  </li>
</template>
