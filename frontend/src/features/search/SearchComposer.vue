<script setup lang="ts">
import { MagnifyingGlassIcon } from '@heroicons/vue/24/outline'
import { watchPostEffect, ref } from 'vue'
import { useI18nStore } from '@/i18n/store'

defineProps<{ maxLength?: number; disabled?: boolean }>()
const query = defineModel<string>({ required: true })
const input = ref<HTMLTextAreaElement>()
const i18n = useI18nStore()

watchPostEffect(() => {
  const element = input.value
  if (element && element.value === query.value) {
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 280)}px`
  }
})
</script>

<template>
  <div class="card-filled mb-4 p-4">
    <div class="flex items-start gap-2">
      <MagnifyingGlassIcon class="mt-2 size-5 shrink-0" style="color: rgb(var(--md-on-surface-variant))" aria-hidden="true" />
      <textarea ref="input" v-model="query" rows="2" :maxlength="maxLength" :disabled="disabled"
        class="min-w-0 flex-1 resize-none overflow-y-auto rounded-lg bg-transparent px-2 text-body-lg focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[rgb(var(--md-primary))]"
        :placeholder="i18n.t('searchInputPlaceholder')" :aria-label="i18n.t('searchModeText')" />
      <slot name="controls" />
    </div>
    <slot />
  </div>
</template>
