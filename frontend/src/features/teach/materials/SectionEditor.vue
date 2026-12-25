<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ExternalLink, Eye, Pencil, Plus, Trash2 } from '@lucide/vue'
import { materialLimits, type MaterialSection } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { materialLanguage } from '@/ui/text/materialLanguage'
import MaterialText from '@/ui/text/MaterialText.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Textarea } from '@/ui/components/textarea'

/** One section of a material, to read (`locked`) or to correct. `original` opens the original where the section is in it. */
defineProps<{ locked: boolean; submitted: boolean; original?: string }>()
const section = defineModel<MaterialSection>({ required: true })
const emit = defineEmits<{ add: []; remove: [] }>()
const i18n = useI18nStore()
const id = useId()
/** Markdown is written with its marks and read without them, so its table or formula is checked as a learner sees it. */
const viewing = ref(false)
const empty = computed(() => !section.value.text.trim())
// A section without text was just added, or asked for because it has none.
onMounted(() => { if (empty.value) document.getElementById(`${id}-text`)?.focus() })
</script>

<template>
  <div class="grid gap-4 px-4 pt-1 pb-5">
    <template v-if="!locked">
      <Field v-show="!viewing">
        <FieldLabel :for="`${id}-text`">{{ i18n.t('materialText') }}</FieldLabel>
        <Textarea :id="`${id}-text`" v-model="section.text" rows="10" class="max-h-[60svh] leading-relaxed" v-bind="materialLanguage(false)" :aria-invalid="submitted && empty" />
        <FieldError v-if="submitted && empty">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <div class="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel :for="`${id}-locator`">{{ i18n.t('materialLocator') }}</FieldLabel>
          <Input :id="`${id}-locator`" v-model="section.locator" class="pointer-coarse:h-11" dir="auto" :maxlength="materialLimits.locator" />
        </Field>
        <Field>
          <FieldLabel :for="`${id}-format`">{{ i18n.t('materialTextFormat') }}</FieldLabel>
          <NativeSelect :id="`${id}-format`" v-model="section.format" class="pointer-coarse:h-11">
            <NativeSelectOption value="plain">{{ i18n.t('materialTextPlain') }}</NativeSelectOption>
            <NativeSelectOption value="markdown">{{ i18n.t('materialTextMarkdown') }}</NativeSelectOption>
          </NativeSelect>
        </Field>
      </div>
    </template>
    <MaterialText v-if="locked || viewing" class="leading-relaxed" :class="!locked && 'order-first rounded-lg border p-4'" :text="section.text" :format="section.format" v-bind="materialLanguage(false)" />
    <div class="flex flex-wrap items-center gap-1">
      <Button v-if="!locked" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="viewing = !viewing">
        <component :is="viewing ? Pencil : Eye" aria-hidden="true" />{{ i18n.t(viewing ? 'teachSectionWrite' : 'teachSectionView') }}
      </Button>
      <Button v-if="original" as-child variant="ghost" size="sm" class="pointer-coarse:h-11"><a :href="original" target="_blank" rel="noopener">{{ i18n.t('teachSectionOriginal') }}<ExternalLink aria-hidden="true" /></a></Button>
      <template v-if="!locked">
        <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="emit('add')"><Plus aria-hidden="true" />{{ i18n.t('teachSectionAddAfter') }}</Button>
        <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="emit('remove')"><Trash2 aria-hidden="true" />{{ i18n.t('materialRemoveSection') }}</Button>
      </template>
    </div>
  </div>
</template>
