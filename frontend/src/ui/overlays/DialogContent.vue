<script setup lang="ts">
import GeneratedDialogContent from '../components/dialog/DialogContent.vue'
import OverlayClose from './OverlayClose.vue'

const props = withDefaults(defineProps<{ showCloseButton?: boolean }>(), { showCloseButton: true })
</script>

<template>
  <GeneratedDialogContent :show-close-button="false">
    <slot />
    <OverlayClose v-if="props.showCloseButton" />
  </GeneratedDialogContent>
</template>
