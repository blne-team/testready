<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { supportedLocales, type Locale, type SiteLanguageSettings } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import { NativeSelect } from '@/ui/components/native-select'
import { Switch } from '@/ui/components/switch'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { siteSettingsApi } from './api'

/**
 * The site's languages. The owner offers any of the supported interface languages, each a full translation of the
 * interface, with one of them as the default. The content language is the one language the site's exams, lectures and
 * materials are written in, whichever interface a visitor uses.
 */
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const saved = ref<SiteLanguageSettings>()
/** The offered languages are kept in the supported languages' order, so offering the same ones is no change. */
const { draft, dirty: changed, reset, commit } = useDraft(saved)

const offered = computed(() => supportedLocales.filter(row => draft.value?.enabled.includes(row.code)))

function setOffered(code: Locale, offer: boolean) {
  if (!draft.value) return
  const enabled = new Set(draft.value.enabled)
  if (offer) enabled.add(code)
  else enabled.delete(code)
  draft.value.enabled = supportedLocales.map(row => row.code).filter(entry => enabled.has(entry))
}

const ordered = (settings: SiteLanguageSettings) =>
  ({ ...settings, enabled: supportedLocales.map(row => row.code).filter(code => settings.enabled.includes(code)) })

function load() {
  return run(async signal => {
    const settings = await siteSettingsApi.languages(signal)
    if (signal.aborted) return
    commit(ordered(settings))
  }, 'requestLoadFailed')
}

function save() {
  const current = draft.value
  if (!current || !changed.value) return
  const { enabled, defaultLocale, contentLocale, revision } = current
  return run(async signal => {
    const settings = await siteSettingsApi.saveLanguages({ enabled, defaultLocale, contentLocale }, revision, signal)
    if (signal.aborted) return
    commit(ordered(settings))
    toast.success(i18n.t('siteLanguagesSaved'))
  }, 'commonSaveError')
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <PageHeader :title="i18n.t('siteLanguagesTitle')" :description="i18n.t('siteLanguagesIntro')" />
    <DiscardChangesGuard :dirty="changed" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!saved || failure?.status === 409" variant="outline" size="sm" :disabled="busy" @click="load">
        {{ i18n.t(saved ? 'commonReload' : 'commonRetry') }}
      </Button>
    </WorkspaceNotice>

    <LoadingState v-if="!saved && busy" />

    <form v-if="draft" class="space-y-6" :aria-busy="busy" @submit.prevent="save">
      <section class="space-y-3" :aria-labelledby="`${id}-offered`">
        <h2 :id="`${id}-offered`" class="text-lg font-semibold">{{ i18n.t('siteLanguagesOffered') }}</h2>
        <ItemGroup class="divide-y rounded-lg border">
          <Item v-for="row in supportedLocales" :key="row.code" role="listitem" class="rounded-none">
            <ItemContent class="min-w-40">
              <ItemTitle>
                <span :lang="row.code">{{ row.nativeName }}</span>
                <Badge v-if="row.code === draft.defaultLocale" variant="secondary">{{ i18n.t('siteLanguagesDefaultBadge') }}</Badge>
              </ItemTitle>
              <ItemDescription>{{ i18n.languageName(row.code) }}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Switch :model-value="draft.enabled.includes(row.code)" :disabled="busy || row.code === draft.defaultLocale"
                :aria-label="i18n.t('siteLanguagesOffer', { language: i18n.languageName(row.code) })" @update:model-value="setOffered(row.code, $event)" />
            </ItemActions>
          </Item>
        </ItemGroup>
      </section>

      <Field>
        <FieldLabel :for="`${id}-default`">{{ i18n.t('siteLanguagesDefault') }}</FieldLabel>
        <div class="sm:max-w-72">
          <NativeSelect :id="`${id}-default`" v-model="draft.defaultLocale" class="w-full" :disabled="busy" :aria-describedby="`${id}-default-hint`">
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
            <NativeSelect :id="`${id}-content-locale`" v-model="draft.contentLocale" class="w-full" :disabled="busy" :aria-describedby="`${id}-content-hint`">
              <option v-for="row in supportedLocales" :key="row.code" :value="row.code" :lang="row.code">{{ row.nativeName }}</option>
            </NativeSelect>
          </div>
          <FieldDescription :id="`${id}-content-hint`">{{ i18n.t('siteContentLanguageHint') }}</FieldDescription>
        </Field>
      </section>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !changed">{{ i18n.t('siteLanguagesSave') }}</Button>
        <Button v-if="changed" type="button" variant="ghost" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </form>
  </section>
</template>
