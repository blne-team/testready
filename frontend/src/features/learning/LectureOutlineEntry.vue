<script setup lang="ts">
import { Check, Clock, Lock } from '@lucide/vue'
import type { LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import LectureSyllabusStatus from './LectureSyllabusStatus.vue'
import type { LectureAccess } from './outline'
import ContentName from '@/ui/ContentName.vue'

/**
 * A lecture as a learner's outline lists it: done or not, its title, and its latest checkpoint score; or, when they cannot
 * open it (`access`), its title marked by a lock or a clock. In the sidebar (`compact`) the title keeps to one line.
 */
const { access = 'open' } = defineProps<{ title: string; completed: boolean; checkpoint?: LectureAttempt; compact?: boolean; access?: LectureAccess }>()
const i18n = useI18nStore()
</script>

<template>
  <Lock v-if="access === 'paid'" class="size-4 shrink-0 text-muted-foreground" role="img" :aria-label="i18n.t('paidContentBadge')" />
  <Clock v-else-if="access === 'upcoming'" class="size-4 shrink-0 text-muted-foreground" role="img" :aria-label="i18n.t('lectureComingSoon')" />
  <Check v-else-if="completed" class="size-4 shrink-0 text-primary" role="img" :aria-label="i18n.t('lectureCompleted')" />
  <domain.lecture v-else class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  <span class="min-w-0 flex-1 group-data-[collapsible=icon]:sr-only" :class="{ 'text-muted-foreground': access === 'upcoming' }">
    <span class="block" :class="compact ? 'truncate' : 'wrap-anywhere'"><ContentName>{{ title }}</ContentName></span>
    <LectureSyllabusStatus v-if="access === 'open'" :checkpoint="checkpoint" />
  </span>
</template>
