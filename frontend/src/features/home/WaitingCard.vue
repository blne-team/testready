<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

/** One thing that waits for the learner: a link to it, or a button that starts it. The tone says what kind of thing it is. */
const props = defineProps<{ tone: 'urgent' | 'retry' | 'exam'; title: string; detail: string; to?: RouteLocationRaw; disabled?: boolean }>()
const emit = defineEmits<{ choose: [] }>()
const tones = { urgent: 'bg-destructive text-destructive-foreground', retry: 'bg-attention text-attention-foreground', exam: 'bg-secondary text-secondary-foreground' } as const
</script>

<template>
  <component :is="props.to ? 'RouterLink' : 'button'" :to="to" :type="to ? undefined : 'button'" :disabled="to ? undefined : disabled"
    class="grid content-start gap-1 rounded-2xl p-5 text-start transition-opacity hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60" :class="tones[tone]"
    @click="to || emit('choose')">
    <span class="text-base font-semibold wrap-anywhere"><bdi>{{ title }}</bdi></span>
    <span class="text-sm wrap-anywhere"><bdi>{{ detail }}</bdi></span>
  </component>
</template>
