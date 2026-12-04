<script setup lang="ts">
import type { ManagedCollection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

defineProps<{ status: ManagedCollection['status'] }>()
const i18n = useI18nStore()
</script>

<template>
  <Badge v-if="status === 'published'" variant="secondary">{{ i18n.t('managerPublished') }}</Badge>
  <Badge v-else-if="status === 'archived'" variant="outline" class="text-muted-foreground">{{ i18n.t('managerArchived') }}</Badge>
  <Badge v-else variant="outline">{{ i18n.t('managerDraft') }}</Badge>
</template>
