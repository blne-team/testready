<script setup lang="ts">
import { useId } from 'vue'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Textarea } from '@/ui/components/textarea'
import DeckErrors from './DeckErrors.vue'
import { useDeckIssues } from './deckFields'

defineProps<{ label: string; max: number; path: string; rows?: number }>()
const value = defineModel<string>({ required: true })
const i18n = useI18nStore()
const id = useId()
const issues = useDeckIssues()
</script>

<template>
  <Field class="gap-1.5" :data-invalid="issues(path).length > 0 || undefined">
    <div class="flex items-center justify-between gap-3">
      <FieldLabel :for="id">{{ label }}</FieldLabel>
      <span :id="id + '-budget'" class="text-xs tabular-nums text-muted-foreground">{{ value.length }} / {{ max }}</span>
    </div>
    <Textarea v-if="rows" :id="id" v-model="value" :rows="rows" :maxlength="max" v-bind="i18n.content"
      :aria-invalid="issues(path).length > 0" :aria-describedby="id + '-budget ' + id + '-errors'" />
    <Input v-else :id="id" v-model="value" :maxlength="max" v-bind="i18n.content"
      :aria-invalid="issues(path).length > 0" :aria-describedby="id + '-budget ' + id + '-errors'" />
    <div v-if="issues(path).length" :id="id + '-errors'"><DeckErrors :path="path" /></div>
  </Field>
</template>
