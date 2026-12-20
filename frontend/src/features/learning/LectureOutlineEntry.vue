<script setup lang="ts">
import { Check, Lock } from '@lucide/vue'
import type { LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import PaidBadge from '@/ui/PaidBadge.vue'
import LectureSyllabusStatus from './LectureSyllabusStatus.vue'

/**
 * A lecture as a learner's outline lists it: done or not, its title, and its latest checkpoint score; or, when it is paid
 * content (`paid`), its title marked paid. In the sidebar (`compact`) the title keeps to one line and a lock marks it.
 */
defineProps<{ title: string; completed: boolean; checkpoint?: LectureAttempt; compact?: boolean; paid?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <Lock v-if="paid" class="size-4 shrink-0 text-muted-foreground" role="img" :aria-label="i18n.t('paidContentBadge')" />
  <Check v-else-if="completed" class="size-4 shrink-0 text-primary" role="img" :aria-label="i18n.t('lectureCompleted')" />
  <domain.lecture v-else class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  <span class="min-w-0 flex-1 group-data-[collapsible=icon]:sr-only">
    <span class="block" :class="compact ? 'truncate' : 'wrap-anywhere'" v-bind="i18n.content">{{ title }}</span>
    <LectureSyllabusStatus v-if="!paid" :checkpoint="checkpoint" />
  </span>
  <PaidBadge v-if="paid && !compact" />
</template>
