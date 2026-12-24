<script setup lang="ts">
import type { LockedContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import LockedBadge from '@/ui/LockedBadge.vue'
import AskForAccess from './AskForAccess.vue'

/** What the page of a locked item shows in its place: that it does not open, the note its course's staff wrote, and the way to ask for it. */
defineProps<{ item: string; locked: LockedContent }>()
const emit = defineEmits<{ opened: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <section class="grid justify-items-start gap-2 rounded-xl border p-5">
    <LockedBadge />
    <p>{{ i18n.t('lockedContentBody') }}</p>
    <p v-if="locked.note" class="whitespace-pre-line wrap-anywhere"><ContentName>{{ locked.note }}</ContentName></p>
    <AskForAccess :item="item" @opened="emit('opened')" />
  </section>
</template>
