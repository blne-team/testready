<script setup lang="ts">
import { computed, useId } from 'vue'
import { supportedLocales, type Locale, type OrganizationSettings } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useOrganization } from '@/app/access/organization'
import { useI18nStore } from '@/i18n/store'
import PageSection from '@/ui/page/PageSection.vue'
import { Badge } from '@/ui/components/badge'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Switch } from '@/ui/components/switch'
import { useSection } from '../useSettings'

/**
 * The interface languages offered, any the product supports, with the one visitors start in; and the one language all
 * study content is written in, whichever interface someone uses.
 */
const props = defineProps<{ saved: OrganizationSettings['languages'] }>()
const i18n = useI18nStore()
const id = useId()
const section = useSection('languages', () => props.saved, useOrganization().setLanguages)
const { draft, busy } = section
const offered = computed(() => supportedLocales.filter(({ code }) => draft.value.enabled.includes(code)))
/** Offered languages keep the product's order, so offering the same ones is no change. */
const offer = (code: Locale, on: boolean) => {
  draft.value.enabled = supportedLocales.map(row => row.code).filter(entry => entry === code ? on : draft.value.enabled.includes(entry))
}
</script>

<template>
  <DraftForm :part="section" valid>
    <PageSection panel :title="i18n.t('siteLanguagesOffered')">
      <ul class="divide-y rounded-lg border">
        <li v-for="row in supportedLocales" :key="row.code" class="flex min-h-14 items-center gap-3 px-4 py-2">
          <label :for="`${id}-${row.code}`" class="grid min-w-0 flex-1 text-sm">
            <span class="flex flex-wrap items-center gap-2 font-medium"><span :lang="row.code">{{ row.nativeName }}</span><Badge v-if="row.code === draft.default" variant="secondary">{{ i18n.t('siteLanguagesDefaultBadge') }}</Badge></span>
            <span class="text-muted-foreground">{{ i18n.languageName(row.code) }}</span>
          </label>
          <Switch :id="`${id}-${row.code}`" :model-value="draft.enabled.includes(row.code)" :disabled="busy || row.code === draft.default" @update:model-value="offer(row.code, $event)" />
        </li>
      </ul>
    </PageSection>
    <Field>
      <FieldLabel :for="`${id}-default`">{{ i18n.t('siteLanguagesDefault') }}</FieldLabel>
      <NativeSelect :id="`${id}-default`" v-model="draft.default" :disabled="busy" :aria-describedby="`${id}-default-hint`">
        <NativeSelectOption v-for="row in offered" :key="row.code" :value="row.code" :lang="row.code">{{ row.nativeName }}</NativeSelectOption>
      </NativeSelect>
      <FieldDescription :id="`${id}-default-hint`">{{ i18n.t('siteLanguagesDefaultHint') }}</FieldDescription>
    </Field>
    <Field>
      <FieldLabel :for="`${id}-content`">{{ i18n.t('siteContentLanguage') }}</FieldLabel>
      <NativeSelect :id="`${id}-content`" v-model="draft.content" :disabled="busy" :aria-describedby="`${id}-content-hint`">
        <NativeSelectOption v-for="row in supportedLocales" :key="row.code" :value="row.code" :lang="row.code">{{ row.nativeName }}</NativeSelectOption>
      </NativeSelect>
      <FieldDescription :id="`${id}-content-hint`">{{ i18n.t('siteContentLanguageHint') }}</FieldDescription>
    </Field>
  </DraftForm>
</template>
