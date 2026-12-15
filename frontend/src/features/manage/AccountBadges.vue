<script setup lang="ts">
import type { AccountRole, AccountStatus } from '@testready/shared'
import { roleLabels } from '@/app/roles'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

/**
 * An account's role and, when known, its status: an invited account says when its invitation link expires (or that it
 * has), and the full view also shows an active account's pending recovery link.
 */
const props = defineProps<{ role: AccountRole; status?: AccountStatus; linkExpiresAt?: number | null; current: boolean; compact?: boolean }>()
const i18n = useI18nStore()
const linkOpen = () => props.linkExpiresAt != null && props.linkExpiresAt > Date.now()
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-1">
    <Badge :variant="role === 'learner' ? 'outline' : 'secondary'">{{ i18n.t(roleLabels[role]) }}</Badge>
    <template v-if="status === 'invited'">
      <Badge variant="secondary">{{ i18n.t('managerInvited') }}</Badge>
      <span class="text-xs text-muted-foreground">
        {{ linkOpen() ? i18n.t('managerLinkExpires', { date: i18n.d(linkExpiresAt!, 'date') }) : i18n.t('managerLinkExpired') }}
      </span>
    </template>
    <Badge v-else-if="status === 'suspended'" variant="destructive">{{ i18n.t('managerSuspended') }}</Badge>
    <template v-else-if="status === 'active' && !compact">
      <Badge variant="outline">{{ i18n.t('managerActive') }}</Badge>
      <span v-if="linkOpen()" class="text-xs text-muted-foreground">
        {{ i18n.t('managerRecoveryLinkExpiresOn', { date: i18n.d(linkExpiresAt!, 'dateTime') }) }}
      </span>
    </template>
    <Badge v-if="current" variant="outline">{{ i18n.t('managerCurrentUser') }}</Badge>
  </span>
</template>
