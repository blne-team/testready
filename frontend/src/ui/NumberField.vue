<script lang="ts">
/** The whole numbers a setting takes, from `min` to `max`. */
export interface NumberRange { min: number; max: number }

/** Whether `value` is a whole number within `range`. */
export const inRange = (value: number, { min, max }: NumberRange) => Number.isInteger(value) && value >= min && value <= max
</script>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'

/**
 * A whole-number field, the one form of a limit, quota or priority wherever one is set: the value is kept in its own unit
 * (bytes, say) and entered in `scale`s of it (whole mebibytes), checked against `range` in its own unit once the form
 * is `submitted`. The field is described by its hint, or by its error while it shows one.
 */
const value = defineModel<number>({ required: true })
const props = withDefaults(defineProps<{ label: string; hint: string; range: NumberRange; scale?: number; disabled?: boolean; submitted: boolean }>(), { scale: 1 })
const i18n = useI18nStore()
const id = useId()
const invalid = computed(() => props.submitted && !inRange(value.value, props.range))
/** The range in the unit the field is entered in. */
const entered = computed(() => ({ min: Math.ceil(props.range.min / props.scale), max: Math.floor(props.range.max / props.scale) }))

function set(text: string | number) {
  value.value = text === '' ? Number.NaN : Math.round(Number(text) * props.scale)
}
</script>

<template>
  <Field orientation="responsive" class="gap-2 @md/field-group:gap-6" :data-invalid="invalid || undefined">
    <FieldContent>
      <FieldLabel :for="id">{{ label }}</FieldLabel>
      <FieldError v-if="invalid" :id="`${id}-note`">
        {{ i18n.t('commonNumberRange', { min: i18n.n(entered.min), max: i18n.n(entered.max) }) }}
      </FieldError>
      <FieldDescription v-else :id="`${id}-note`">{{ hint }}</FieldDescription>
    </FieldContent>
    <Input :id="id" :model-value="value / scale" type="number" step="1" :min="entered.min" :max="entered.max" :disabled="disabled"
      class="tabular-nums @md/field-group:basis-36 @md/field-group:shrink-0" :aria-invalid="invalid" :aria-describedby="`${id}-note`" @update:model-value="set" />
  </Field>
</template>
