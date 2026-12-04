<script setup lang="ts">
import { Button, type ButtonVariants } from '@/ui/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'

/** A board tool: an icon button named by its tooltip, large enough to tap on touch screens. */
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; variant?: ButtonVariants['variant'] }>()
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Button :variant="variant ?? 'ghost'" size="icon-sm" class="pointer-coarse:size-11" :aria-label="label" v-bind="$attrs"><slot /></Button>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
