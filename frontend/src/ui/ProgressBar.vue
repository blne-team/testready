<script setup lang="ts">
import { Progress } from '@/ui/components/progress'

/** How much of something is done, `value` of `max`, named by `label`. It fills in the direction the page reads. */
defineProps<{ value: number; max: number; label: string }>()
</script>

<template><Progress class="rtl:-scale-x-100" :model-value="max ? 100 * value / max : 0" :aria-label="label" /></template>
