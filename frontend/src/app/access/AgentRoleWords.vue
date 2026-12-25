<script setup lang="ts">
import { personalRole, type AgentRole } from '@testready/shared'
import { placeWords, useRoleNames, type RolePlace } from '@/app/access/accessWords'
import { useI18nStore } from '@/i18n/store'

/** A role an agent holds, in words: which, where and until when. */
defineProps<{ role: AgentRole }>()
const i18n = useI18nStore()
const { nameOf } = useRoleNames()
</script>

<template>
  <p class="min-w-0 wrap-anywhere">
    <span v-if="role.roleId === personalRole" class="font-medium">{{ i18n.t('agentAccessOwnSpace') }}</span>
    <template v-else>
      <bdi class="font-medium">{{ nameOf(role.roleId, role.roleName) }}</bdi>
      · {{ i18n.t(placeWords[role.scope.kind as RolePlace]) }}<template v-if="role.scope.kind !== 'organization'"> · <bdi>{{ role.scope.name }}</bdi></template>
    </template>
    <template v-if="role.expiresAt"> · {{ i18n.t('reachUntil', { date: i18n.d(role.expiresAt, 'date') }) }}</template>
  </p>
</template>
