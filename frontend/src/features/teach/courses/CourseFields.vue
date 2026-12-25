<script setup lang="ts">
import { useId } from 'vue'
import { collectionLimits, type Subject } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Textarea } from '@/ui/components/textarea'
import type { CourseAbout } from '../api'

/** What one says of a course: its name, what one learns in it, and its subject. */
defineProps<{ subjects: readonly Subject[]; disabled?: boolean }>()
const about = defineModel<CourseAbout>({ required: true })
const i18n = useI18nStore()
const id = useId()
</script>

<template>
  <Field><FieldLabel :for="`${id}-title`">{{ i18n.t('itemName') }}</FieldLabel><Input :id="`${id}-title`" v-model="about.title" dir="auto" autocomplete="off" required :maxlength="collectionLimits.title" :disabled="disabled" /></Field>
  <Field><FieldLabel :for="`${id}-summary`">{{ i18n.t('teachCourseSummary') }}</FieldLabel><Textarea :id="`${id}-summary`" v-model="about.summary" dir="auto" :rows="3" :maxlength="collectionLimits.summaryChars" :disabled="disabled" /></Field>
  <Field v-if="subjects.length">
    <FieldLabel :for="`${id}-subject`">{{ i18n.t('courseSubject') }}</FieldLabel>
    <NativeSelect :id="`${id}-subject`" :model-value="about.subjectId ?? ''" :disabled="disabled" @update:model-value="value => { about.subjectId = value ? String(value) : null }">
      <NativeSelectOption value="">{{ i18n.t('teachNoSubject') }}</NativeSelectOption>
      <NativeSelectOption v-for="subject in subjects" :key="subject.id" :value="subject.id">{{ subject.name }}</NativeSelectOption>
    </NativeSelect>
  </Field>
</template>
