<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'

/**
 * Asks, while a document is read, whether to recognize the text of its scanned pages on this device (`ocr.ts`): the one
 * offer every document import makes (`DocumentReading.offerRecognition`). Declining, or closing the dialog, reads the
 * document without them.
 */
const i18n = useI18nStore()
const open = ref(false)
const pages = ref(0)
let answer: ((accepted: boolean) => void) | undefined

function settle(accepted: boolean) {
  answer?.(accepted)
  answer = undefined
  open.value = false
}

watch(open, visible => { if (!visible) settle(false) })

/** Asks about `count` pages without text; resolves with whether to recognize them. */
function offer(count: number) {
  answer?.(false)
  pages.value = count
  open.value = true
  return new Promise<boolean>(resolve => { answer = resolve })
}

defineExpose({ offer })
</script>

<template>
  <ConfirmAction v-model:open="open" :title="i18n.t('textRecognitionTitle')" :description="i18n.t('textRecognitionPages', pages)"
    :confirm-label="i18n.t('textRecognitionAccept')" :cancel-label="i18n.t('textRecognitionSkip')" @confirm="settle(true)" />
</template>
