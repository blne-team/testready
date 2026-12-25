<script setup lang="ts">
/** Where someone is in a task of a few steps: those done and the one at hand, by name. */
defineProps<{ steps: readonly string[]; at: number; label: string }>()
</script>

<template>
  <ol class="flex gap-2" :aria-label="label">
    <li v-for="(step, index) in steps" :key="step" :aria-current="index === at ? 'step' : undefined" class="grid flex-1 content-start gap-1.5 text-xs text-muted-foreground aria-[current=step]:font-medium aria-[current=step]:text-foreground">
      <span class="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span class="block h-full origin-left rounded-full bg-primary transition-transform duration-300 ease-out-strong rtl:origin-right" :class="index <= at ? 'scale-x-100' : 'scale-x-0'" />
      </span>
      {{ step }}
    </li>
  </ol>
</template>
