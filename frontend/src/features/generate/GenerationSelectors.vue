<script setup lang="ts">
import { useId } from 'vue'
import { Difficulty, supportedLocales, type Locale } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldGroup, FieldLabel } from '@/ui/components/field'
import { NativeSelect } from '@/ui/components/native-select'

/** Difficulty and the language the questions are written in. Any supported content language can be chosen. */
defineProps<{ disabled?: boolean }>()
const difficulty = defineModel<Difficulty>('difficulty', { required: true })
const language = defineModel<Locale>('language', { required: true })
const i18n = useI18nStore()
const id = useId()
const difficulties = [
  { value: Difficulty.Easy, label: 'diffEasy' },
  { value: Difficulty.Medium, label: 'diffMedium' },
  { value: Difficulty.Hard, label: 'diffHard' },
] as const
</script>

<template>
  <FieldGroup class="grid gap-4 sm:grid-cols-2">
    <Field>
      <FieldLabel :for="`${id}-difficulty`">{{ i18n.t('genDifficulty') }}</FieldLabel>
      <NativeSelect :id="`${id}-difficulty`" v-model="difficulty" class="w-full" :disabled="disabled">
        <option v-for="option in difficulties" :key="option.value" :value="option.value">{{ i18n.t(option.label) }}</option>
      </NativeSelect>
    </Field>
    <Field>
      <FieldLabel :for="`${id}-language`">{{ i18n.t('genLanguage') }}</FieldLabel>
      <NativeSelect :id="`${id}-language`" v-model="language" class="w-full" :disabled="disabled">
        <option v-for="option in supportedLocales" :key="option.code" :value="option.code" :lang="option.code">{{ option.nativeName }}</option>
      </NativeSelect>
    </Field>
  </FieldGroup>
</template>
