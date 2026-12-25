<script setup lang="ts">
import { ArrowRight, Timer } from '@lucide/vue'
import type { RouteLocationRaw } from 'vue-router'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListRow from '@/ui/lists/ListRow.vue'

/** One thing that waits for the learner: a link to it, or a button that starts it. The tone says what kind of thing it is. */
defineProps<{ tone: 'urgent' | 'retry' | 'exam'; title: string; detail: string; to?: RouteLocationRaw; disabled?: boolean }>()
const emit = defineEmits<{ choose: [] }>()
const tones = {
  urgent: { icon: Timer, class: 'bg-destructive text-destructive-foreground' },
  retry: { icon: domain.mistakeBoard, class: 'bg-attention text-attention-foreground' },
  exam: { icon: domain.exam, class: 'bg-secondary text-secondary-foreground' },
} as const
</script>

<template>
  <ListRow :to="to" action :disabled="disabled" @choose="emit('choose')">
    <template #media><span class="grid size-10 shrink-0 place-items-center rounded-lg" :class="tones[tone].class"><component :is="tones[tone].icon" class="size-5" aria-hidden="true" /></span></template>
    <bdi>{{ title }}</bdi>
    <template #detail><bdi>{{ detail }}</bdi></template>
    <template #end><ArrowRight class="size-4 text-muted-foreground rtl:rotate-180" aria-hidden="true" /></template>
  </ListRow>
</template>
