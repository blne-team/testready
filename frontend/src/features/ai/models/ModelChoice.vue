<script setup lang="ts">
import { computed, useId } from 'vue'
import { Check, Search } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'
import { aiFieldLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { InputGroup, InputGroupAddon } from '@/ui/components/input-group'

/** Which model, typed, or found among those the provider listed (`models`), as a provider lists hundreds. */
const model = defineModel<string>({ required: true })
const props = defineProps<{ models: readonly string[]; submitted: boolean; disabled: boolean }>()
const i18n = useI18nStore()
const id = useId()
const missing = computed(() => props.submitted && !model.value.trim())
const found = computed(() => {
  const words = model.value.toLowerCase().split(/\s+/)
  return props.models.filter(entry => words.every(word => entry.toLowerCase().includes(word)))
})
/** It is typed, and the provider did not name it. */
const unlisted = computed(() => props.models.length > 0 && !found.value.length)
</script>

<template>
  <Field :data-invalid="missing || undefined">
    <FieldLabel :for="`${id}-model`">{{ i18n.t('configSectionModel') }}</FieldLabel>
    <ListboxRoot v-if="models.length" :model-value="model" class="grid gap-2" :disabled="disabled" highlight-on-hover selection-behavior="replace">
      <InputGroup>
        <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
        <ListboxFilter :id="`${id}-model`" v-model="model" data-slot="input-group-control" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" :maxlength="aiFieldLimits.modelChars" :disabled="disabled"
          class="h-9 min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground md:text-sm" :aria-invalid="missing" :aria-describedby="`${id}-note`" :placeholder="i18n.t('aiModelFind')" />
      </InputGroup>
      <ListboxContent v-if="found.length" class="max-h-56 overflow-y-auto rounded-lg border p-1" :aria-label="i18n.t('managerAiModels')">
        <ListboxItem v-for="entry in found" :key="entry" :value="entry" dir="ltr" class="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11" @select="model = entry">
          <span class="min-w-0 flex-1 wrap-anywhere">{{ entry }}</span><Check v-if="entry === model" class="size-4 shrink-0" aria-hidden="true" />
        </ListboxItem>
      </ListboxContent>
    </ListboxRoot>
    <Input v-else :id="`${id}-model`" v-model="model" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" :maxlength="aiFieldLimits.modelChars" :disabled="disabled" :aria-invalid="missing" :aria-describedby="`${id}-note`" />
    <FieldError v-if="missing" :id="`${id}-note`">{{ i18n.t('contentFieldRequired') }}</FieldError>
    <FieldDescription v-else :id="`${id}-note`" role="status" :class="!unlisted && 'sr-only'">{{ unlisted ? i18n.t('aiModelUnlisted') : '' }}</FieldDescription>
  </Field>
</template>
