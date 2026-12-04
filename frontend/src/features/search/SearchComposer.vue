<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { InputGroup, InputGroupAddon, InputGroupTextarea } from '@/ui/components/input-group'

/** The search question box. Enter submits the form; Shift+Enter starts a new line. The actions sit below the text. */
defineProps<{ maxLength?: number; disabled?: boolean }>()
const query = defineModel<string>({ required: true })
const i18n = useI18nStore()

function submit(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  ;(event.target as HTMLTextAreaElement).form?.requestSubmit()
}
</script>

<template>
  <InputGroup class="bg-card">
    <InputGroupTextarea v-model="query" rows="2" :maxlength="maxLength" :disabled="disabled" class="max-h-72 min-h-16 text-base"
      :placeholder="i18n.t('searchInputPlaceholder')" :aria-label="i18n.t('searchModeText')" @keydown.enter.exact="submit" />
    <InputGroupAddon align="block-end" class="flex-wrap justify-end gap-2 border-t pt-3">
      <slot />
    </InputGroupAddon>
  </InputGroup>
</template>
