<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'

/**
 * A switch sized by the text around it (in a lesson, whose type scales with its page), drawn as the design system's
 * switch is; the generated `Switch` keeps the interface's fixed size. `label` names it.
 */
defineProps<{ label: string }>()
const on = defineModel<boolean>({ required: true })
</script>

<template>
  <SwitchRoot v-model="on" :aria-label="label"
    class="peer inline-flex h-[1.25em] w-[2.25em] shrink-0 items-center rounded-full border border-transparent shadow-xs outline-none transition-all focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80">
    <SwitchThumb
      class="pointer-events-none block size-[1.125em] rounded-full bg-background ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0 rtl:data-[state=checked]:-translate-x-[calc(100%-2px)] rtl:data-[state=unchecked]:-translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground" />
  </SwitchRoot>
</template>
