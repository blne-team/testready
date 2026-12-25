<script setup lang="ts">
import { Button } from '@/ui/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'

/** A board tool: an icon button named by its tooltip, large enough to tap on touch screens. */
defineOptions({ inheritAttrs: false })
defineProps<{ label: string }>()
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="label" v-bind="$attrs"><slot /></Button>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
