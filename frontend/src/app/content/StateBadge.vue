<script setup lang="ts">
import type { ContentState } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'

/** Where something staff prepare stands with its learners. */
defineProps<{ state: ContentState }>()
const i18n = useI18nStore()
const states = {
  draft: { label: 'managerDraft', variant: 'outline' }, submitted: { label: 'stateSubmitted', variant: 'default' }, published: { label: 'managerPublished', variant: 'secondary' },
  changed: { label: 'materialChanges', variant: 'outline' }, archived: { label: 'managerArchived', variant: 'outline' },
} as const satisfies Record<ContentState, { label: TextKey; variant: string }>
</script>

<template><Badge :variant="states[state].variant" class="shrink-0">{{ i18n.t(states[state].label) }}</Badge></template>
