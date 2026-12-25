<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import { Upload } from '@lucide/vue'
import { Button, type ButtonVariants } from '../components/button'

/**
 * Opens the browser's file chooser for one file of the `accept` types and hands the chosen file on. The same file can be
 * chosen again after a failed import. Its button is an outlined one named `label`; a page that opens the chooser from a
 * button of its own (an icon in a toolbar or a composer) puts that button in the default slot and calls `open`.
 */
const props = withDefaults(defineProps<{ accept: string; label?: string; disabled?: boolean; variant?: ButtonVariants['variant']; size?: ButtonVariants['size'] }>(),
  { variant: 'outline' })
const emit = defineEmits<{ select: [file: File] }>()
defineSlots<{ default?: (scope: { open: () => void }) => unknown; icon?: () => unknown }>()
const dialog = useFileDialog({ multiple: false, reset: true })
const open = () => dialog.open({ accept: props.accept })

dialog.onChange(files => {
  const file = files?.[0]
  if (file) emit('select', file)
})
</script>

<template>
  <slot :open="open">
    <Button :variant="variant" :size="size" type="button" :disabled="disabled" @click="open">
      <slot name="icon"><Upload aria-hidden="true" /></slot>{{ label }}
    </Button>
  </slot>
</template>
