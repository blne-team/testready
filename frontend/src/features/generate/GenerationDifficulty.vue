<script setup lang="ts">
import { computed, useId } from 'vue'
import { Difficulty, findLocale } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { NativeSelect } from '@/ui/components/native-select'

/** How hard the generated questions are. They are written in the site's content language. */
defineProps<{ disabled?: boolean }>()
const difficulty = defineModel<Difficulty>({ required: true })
const i18n = useI18nStore()
const id = useId()
const difficulties = [
  { value: Difficulty.Easy, label: 'diffEasy' },
  { value: Difficulty.Medium, label: 'diffMedium' },
  { value: Difficulty.Hard, label: 'diffHard' },
] as const
const language = computed(() => findLocale(i18n.contentLocale)?.nativeName ?? i18n.contentLocale)
</script>

<template>
  <Field>
    <FieldLabel :for="`${id}-difficulty`">{{ i18n.t('genDifficulty') }}</FieldLabel>
    <NativeSelect :id="`${id}-difficulty`" v-model="difficulty" class="w-full" :disabled="disabled" :aria-describedby="`${id}-language`">
      <option v-for="option in difficulties" :key="option.value" :value="option.value">{{ i18n.t(option.label) }}</option>
    </NativeSelect>
    <FieldDescription :id="`${id}-language`">{{ i18n.t('genContentLanguage', { language }) }}</FieldDescription>
  </Field>
</template>
