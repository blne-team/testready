<script setup lang="ts">
import type { AccountRole } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

defineProps<{ role: AccountRole; disabled: boolean; current: boolean; compact?: boolean }>()
const i18n = useI18nStore()
const roleLabels = { learner: 'managerLearner', manager: 'managerStaff', owner: 'managerOwner' } as const
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-1">
    <Badge :variant="role === 'learner' ? 'outline' : 'secondary'">{{ i18n.t(roleLabels[role]) }}</Badge>
    <Badge v-if="disabled" variant="destructive">{{ i18n.t('managerSuspended') }}</Badge>
    <Badge v-else-if="!compact" variant="outline">{{ i18n.t('managerActive') }}</Badge>
    <Badge v-if="current" variant="outline">{{ i18n.t('managerCurrentUser') }}</Badge>
  </span>
</template>
