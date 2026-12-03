<script setup lang="ts" generic="L extends string">
import { ChartBarIcon, LanguageIcon } from '@heroicons/vue/24/outline'
import { Difficulty } from '@exameow/shared'
import BaseSelect from '@/components/common/BaseSelect.vue'
import { useI18nStore } from '@/stores/i18n'

defineProps<{ languages: { value: L; label: string }[]; disabled?: boolean }>()
const difficulty = defineModel<Difficulty>('difficulty', { required: true })
const language = defineModel<L>('language', { required: true })
const i18n = useI18nStore()
const difficulties = [
  { value: Difficulty.Easy, label: 'diffEasy' },
  { value: Difficulty.Medium, label: 'diffMedium' },
  { value: Difficulty.Hard, label: 'diffHard' },
] as const
</script>

<template>
  <fieldset class="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2" :disabled="disabled">
    <div class="min-w-0">
      <p class="mb-2 text-label-md font-semibold tracking-wide" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genDifficulty') }}</p>
      <div class="relative">
        <ChartBarIcon class="pointer-events-none absolute start-3 top-3 z-10 size-5" style="color: rgb(var(--md-on-surface-variant))" aria-hidden="true" />
        <BaseSelect v-model="difficulty" :options="difficulties.map(option => ({ value: option.value, label: i18n.t(option.label) }))"
          :label="i18n.t('genDifficulty')" class="[&>button]:!rounded-xl [&>button]:!ps-10" />
      </div>
    </div>
    <div class="min-w-0">
      <p class="mb-2 text-label-md font-semibold tracking-wide" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genLanguage') }}</p>
      <div class="relative">
        <LanguageIcon class="pointer-events-none absolute start-3 top-3 z-10 size-5" style="color: rgb(var(--md-on-surface-variant))" aria-hidden="true" />
        <BaseSelect v-model="language" :options="languages" :label="i18n.t('genLanguage')" class="[&>button]:!rounded-xl [&>button]:!ps-10" />
      </div>
    </div>
  </fieldset>
</template>
