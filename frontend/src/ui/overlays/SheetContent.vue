<script setup lang="ts">
import { useForwardPropsEmits, type DialogContentEmits } from 'reka-ui'
import GeneratedSheetContent from '../components/sheet/SheetContent.vue'
import OverlayClose from './OverlayClose.vue'

const props = withDefaults(defineProps<{ showCloseButton?: boolean }>(), { showCloseButton: true })
const emit = defineEmits<DialogContentEmits>()
const forwarded = useForwardPropsEmits({}, emit)
</script>

<template>
  <!-- The generated sheet puts its built-in close control last, after the slot. -->
  <GeneratedSheetContent v-bind="forwarded" class="[&>button:last-child]:hidden">
    <slot />
    <OverlayClose v-if="props.showCloseButton" />
  </GeneratedSheetContent>
</template>
