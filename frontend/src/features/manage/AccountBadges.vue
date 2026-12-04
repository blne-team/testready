<script setup lang="ts">
import type { AccountRole } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

defineProps<{ role: AccountRole; disabled: boolean; current: boolean; compact?: boolean }>()
const i18n = useI18nStore()
const roleLabels = { learner: 'managerLearner', manager: 'managerStaff', owner: 'managerOwner' } as const
</script>

<template>
  <span class="access-badges" :class="{ 'access-badges--compact': compact }">
    <span class="access-role" :data-role="role">{{ i18n.t(roleLabels[role]) }}</span>
    <span v-if="disabled || !compact" class="access-status" :class="{ 'access-status--suspended': disabled }">
      {{ i18n.t(disabled ? 'managerSuspended' : 'managerActive') }}
    </span>
    <span v-if="current" class="access-current-user">{{ i18n.t('managerCurrentUser') }}</span>
  </span>
</template>
