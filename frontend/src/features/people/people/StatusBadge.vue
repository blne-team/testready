<script setup lang="ts">
import type { MembershipStatus } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { statusWords } from '@/app/access/accessWords'

defineProps<{ status: MembershipStatus }>()
const i18n = useI18nStore()
const looks: Record<MembershipStatus, string> = { active: 'bg-secondary text-secondary-foreground', invited: 'bg-attention text-attention-foreground', suspended: 'bg-destructive text-destructive-foreground' }
</script>

<template><Badge class="border-transparent" :class="looks[status]">{{ i18n.t(statusWords[status]) }}</Badge></template>
