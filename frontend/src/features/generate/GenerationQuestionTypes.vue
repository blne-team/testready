<script setup lang="ts">
import { computed, useId } from 'vue'
import { Check } from '@lucide/vue'
import { draftQuestionTypes, type QuestionType } from '@testready/shared'
import { questionTypeLabels } from '@/ui/question/questionTypes'
import { useI18nStore } from '@/i18n/store'
import { FieldDescription, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'

/** Which question types to generate and how many of each, within the request's total limit. */
const props = defineProps<{ max: number; disabled?: boolean }>()
const counts = defineModel<Partial<Record<QuestionType, number>>>({ required: true })
const i18n = useI18nStore()
const id = useId()
const selected = computed(() => draftQuestionTypes.filter(type => Object.hasOwn(counts.value, type)))
const total = computed(() => Object.values(counts.value).reduce((sum, count) => sum + (count ?? 0), 0))

function select(types: unknown) {
  const chosen = Array.isArray(types) ? types as QuestionType[] : []
  counts.value = Object.fromEntries(chosen.map(type => [type, counts.value[type] ?? 1]))
}

function setCount(type: QuestionType, value: string | number) {
  counts.value = { ...counts.value, [type]: Number(value) }
}
</script>

<template>
  <FieldSet :disabled="disabled">
    <FieldLegend variant="label">{{ i18n.t('genQuestionTypes') }}</FieldLegend>
    <ToggleGroup type="multiple" variant="outline" :spacing="2" class="flex-wrap justify-start" :model-value="selected"
      :aria-label="i18n.t('genQuestionTypes')" @update:model-value="select">
      <ToggleGroupItem v-for="type in draftQuestionTypes" :key="type" :value="type" size="sm"
        class="data-[state=on]:border-primary/50 data-[state=on]:bg-secondary data-[state=on]:text-secondary-foreground">
        <Check v-if="selected.includes(type)" aria-hidden="true" />{{ i18n.t(questionTypeLabels[type]) }}
      </ToggleGroupItem>
    </ToggleGroup>
    <ul v-if="selected.length" class="divide-y rounded-lg border">
      <li v-for="type in selected" :key="type" class="flex items-center gap-3 px-3 py-2">
        <label :for="`${id}-${type}`" class="flex-1 text-sm">{{ i18n.t(questionTypeLabels[type]) }}</label>
        <Input :id="`${id}-${type}`" :model-value="counts[type]" type="number" min="1" :max="max" required class="w-20 text-center tabular-nums"
          @update:model-value="setCount(type, $event)" />
      </li>
    </ul>
    <FieldDescription :class="total > props.max ? 'text-destructive' : undefined">
      {{ i18n.t('workspaceQuestionLimit', { limit: max }) }}
    </FieldDescription>
  </FieldSet>
</template>
