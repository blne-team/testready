<script setup lang="ts">
import { useId } from 'vue'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Switch } from '@/ui/components/switch'

/** Something a section lets people do or not, with what that means. */
const on = defineModel<boolean>({ required: true })
defineProps<{ label: string; hint: string; disabled?: boolean }>()
const id = useId()
</script>

<template>
  <Field orientation="horizontal" class="items-start rounded-lg border p-4">
    <FieldContent>
      <FieldLabel :for="id">{{ label }}</FieldLabel>
      <FieldDescription :id="`${id}-hint`">{{ hint }}</FieldDescription>
    </FieldContent>
    <Switch :id="id" v-model="on" :disabled="disabled" :aria-describedby="`${id}-hint`" />
  </Field>
</template>
