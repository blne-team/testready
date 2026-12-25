<script setup lang="ts">
import { computed } from 'vue'
import { Check, Copy } from '@lucide/vue'
import { useClipboard } from '@vueuse/core'
import { useI18nStore } from '@/i18n/store'
import { Button, type ButtonVariants } from '../components/button'

/**
 * Copies `text` to the clipboard. The button itself confirms the copy for a moment (its label turns to Copied, which
 * screen readers hear), the one copy feedback every copy action uses; browsers without the Clipboard API copy the
 * legacy way. At an icon size the label names the button without showing.
 */
const props = withDefaults(defineProps<{ text: string; label: string; variant?: ButtonVariants['variant']; size?: ButtonVariants['size'] }>(),
  { variant: 'outline' })
const i18n = useI18nStore()
const { copy, copied } = useClipboard({ source: () => props.text, legacy: true })
const iconOnly = computed(() => props.size?.startsWith('icon'))
</script>

<template>
  <Button type="button" :variant="variant" :size="size" :title="iconOnly ? label : undefined" @click="copy()">
    <Check v-if="copied" aria-hidden="true" /><Copy v-else aria-hidden="true" />
    <span aria-live="polite" :class="{ 'sr-only': iconOnly }">{{ copied ? i18n.t('commonCopied') : label }}</span>
  </Button>
</template>
