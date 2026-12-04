<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { fallbackLocale, supportedLocales, type Locale, type SiteLanguageSettings } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { translationCoverage } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import { NativeSelect } from '@/ui/components/native-select'
import { Progress } from '@/ui/components/progress'
import { Skeleton } from '@/ui/components/skeleton'
import { Switch } from '@/ui/components/switch'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { siteSettingsApi } from './api'

/**
 * The site's languages. Each interface language shows how much of the interface its bundle translates, so the owner can
 * decide whether to offer it; untranslated text appears in English, which is therefore always offered. The content
 * language is the one language the site's exams, lessons and materials are written in, whichever interface a visitor uses.
 */
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const saved = ref<SiteLanguageSettings>()
const enabled = ref<Locale[]>([])
const defaultLocale = ref<Locale>(fallbackLocale)
const contentLocale = ref<Locale>(fallbackLocale)

const rows = supportedLocales.map(locale => {
  const { translated, total } = translationCoverage(locale.code)
  return { ...locale, translated, total, percent: Math.floor((translated / total) * 100) }
})
const fallbackName = rows.find(row => row.code === fallbackLocale)!.nativeName
const offered = computed(() => rows.filter(row => enabled.value.includes(row.code)))
const changed = computed(() => !!saved.value && (saved.value.defaultLocale !== defaultLocale.value || saved.value.contentLocale !== contentLocale.value ||
  saved.value.enabled.length !== enabled.value.length || saved.value.enabled.some(code => !enabled.value.includes(code))))

function apply(settings: SiteLanguageSettings) {
  saved.value = settings
  enabled.value = [...settings.enabled]
  defaultLocale.value = settings.defaultLocale
  contentLocale.value = settings.contentLocale
}

function setOffered(code: Locale, offer: boolean) {
  enabled.value = offer ? [...enabled.value, code] : enabled.value.filter(entry => entry !== code)
}

function load() {
  return run(async signal => {
    const settings = await siteSettingsApi(signal).languages()
    if (!signal.aborted) apply(settings)
  })
}

function save() {
  const current = saved.value
  if (!current || !changed.value) return
  return run(async signal => {
    const settings = await siteSettingsApi(signal).saveLanguages({ enabled: enabled.value, defaultLocale: defaultLocale.value, contentLocale: contentLocale.value }, current.revision)
    if (signal.aborted) return
    apply(settings)
    i18n.applySiteLanguages(settings)
    toast.success(i18n.t('siteLanguagesSaved'))
  }, undefined, 'workspaceAiSaveError')
}

onMounted(load)
</script>

<template>
  <section class="mx-auto w-full max-w-3xl space-y-6">
    <WorkspaceHeading :title="i18n.t('siteLanguagesTitle')" :description="i18n.t('siteLanguagesIntro')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!saved || message === 'managerConflict'" variant="outline" size="sm" :disabled="busy" @click="load">
        {{ i18n.t(saved ? 'workspaceAiReload' : 'savedRetry') }}
      </Button>
    </WorkspaceNotice>

    <div v-if="!saved && busy" class="space-y-3" role="status" :aria-label="i18n.t('savedLoading')">
      <Skeleton v-for="row in 4" :key="row" class="h-16 w-full" />
    </div>

    <form v-if="saved" class="space-y-6" :aria-busy="busy" @submit.prevent="save">
      <section class="space-y-3" :aria-labelledby="`${id}-offered`">
        <div class="space-y-1">
          <h2 :id="`${id}-offered`" class="text-lg font-semibold">{{ i18n.t('siteLanguagesOffered') }}</h2>
          <p class="text-sm text-muted-foreground">{{ i18n.t('siteLanguagesFallback', { language: fallbackName }) }}</p>
        </div>
        <ItemGroup class="divide-y rounded-lg border">
          <Item v-for="row in rows" :key="row.code" role="listitem" class="rounded-none">
            <ItemContent class="min-w-40">
              <ItemTitle>
                <span :lang="row.code">{{ row.nativeName }}</span>
                <Badge v-if="row.code === fallbackLocale" variant="secondary">{{ i18n.t('siteLanguagesFallbackBadge') }}</Badge>
                <Badge v-else-if="row.code === defaultLocale" variant="secondary">{{ i18n.t('siteLanguagesDefaultBadge') }}</Badge>
              </ItemTitle>
              <ItemDescription>{{ row.name }} · {{ i18n.t('siteLanguagesCoverage', { translated: row.translated, total: row.total }) }}</ItemDescription>
              <Progress :model-value="row.percent" class="mt-1 h-1.5 max-w-64 rtl:-scale-x-100"
                :aria-label="i18n.t('siteLanguagesCoverageLabel', { language: row.name })" />
            </ItemContent>
            <ItemActions class="gap-3">
              <span class="w-10 text-end text-sm tabular-nums text-muted-foreground" aria-hidden="true">{{ row.percent }}%</span>
              <Switch :model-value="enabled.includes(row.code)" :disabled="busy || row.code === fallbackLocale || row.code === defaultLocale"
                :aria-label="i18n.t('siteLanguagesOffer', { language: row.name })" @update:model-value="setOffered(row.code, $event)" />
            </ItemActions>
          </Item>
        </ItemGroup>
      </section>

      <Field>
        <FieldLabel :for="`${id}-default`">{{ i18n.t('siteLanguagesDefault') }}</FieldLabel>
        <div class="sm:max-w-72">
          <NativeSelect :id="`${id}-default`" v-model="defaultLocale" class="w-full" :disabled="busy" :aria-describedby="`${id}-default-hint`">
            <option v-for="row in offered" :key="row.code" :value="row.code" :lang="row.code">{{ row.nativeName }}</option>
          </NativeSelect>
        </div>
        <FieldDescription :id="`${id}-default-hint`">{{ i18n.t('siteLanguagesDefaultHint') }}</FieldDescription>
      </Field>

      <section class="space-y-3 border-t pt-6" :aria-labelledby="`${id}-content`">
        <h2 :id="`${id}-content`" class="text-lg font-semibold">{{ i18n.t('siteContentLanguageTitle') }}</h2>
        <Field>
          <FieldLabel :for="`${id}-content-locale`">{{ i18n.t('siteContentLanguage') }}</FieldLabel>
          <div class="sm:max-w-72">
            <NativeSelect :id="`${id}-content-locale`" v-model="contentLocale" class="w-full" :disabled="busy" :aria-describedby="`${id}-content-hint`">
              <option v-for="row in rows" :key="row.code" :value="row.code" :lang="row.code">{{ row.nativeName }}</option>
            </NativeSelect>
          </div>
          <FieldDescription :id="`${id}-content-hint`">{{ i18n.t('siteContentLanguageHint') }}</FieldDescription>
        </Field>
      </section>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !changed">{{ i18n.t('siteLanguagesSave') }}</Button>
        <Button v-if="changed" type="button" variant="ghost" :disabled="busy" @click="apply(saved)">{{ i18n.t('siteLanguagesDiscard') }}</Button>
      </div>
    </form>
  </section>
</template>
