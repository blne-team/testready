<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { emailDomainPattern, siteSignInLimits, type LearnerGroup, type SignInProviderSettings, type SiteSignInSettings } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { siteSettingsApi } from './api'
import SignInProviders from './SignInProviders.vue'

/**
 * How people sign in and join the site: the sign-in providers it offers, and registration. Invitation links always work;
 * the owner can also open registration, so that a provider sign-in whose identity is linked to no account creates an
 * account without permissions of its own, for an email the provider verified in one of the allowed domains (any, when the
 * list is empty), which joins the registration group if the owner chose one. Registration needs a provider. Saved
 * settings reach this browser's sign-in buttons at once.
 */
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const saved = ref<SiteSignInSettings>()
/** The learner groups a registered account can join. */
const groups = ref<LearnerGroup[]>([])
/** Registration as its form edits it: the domains as written, one per line, and the group (the empty string for none). */
const { draft, dirty: changed, reset } = useDraft(() => saved.value && {
  registration: saved.value.registration,
  domainsText: saved.value.allowedDomains.join('\n'),
  groupId: saved.value.registrationGroupId ?? '',
})
const submitted = ref(false)

/** The domains entered, one per line: trimmed, lowercase and distinct, in the order written. */
const domains = computed(() => [...new Set((draft.value?.domainsText ?? '').split('\n').map(line => line.trim().toLowerCase()).filter(Boolean))])
const domainsError = computed(() => {
  const invalid = domains.value.find(domain => !emailDomainPattern.test(domain))
  if (invalid) return i18n.t('siteSignInDomainInvalid', { domain: invalid })
  if (domains.value.length > siteSignInLimits.domains) return i18n.t('siteSignInDomainsTooMany', siteSignInLimits.domains)
  return undefined
})

function apply(settings: SiteSignInSettings) {
  saved.value = settings
  reset()
  submitted.value = false
}

function discard() {
  reset()
  submitted.value = false
}

function changeProviders(providers: SignInProviderSettings[]) {
  if (!saved.value) return
  saved.value = { ...saved.value, providers }
}

function load() {
  return run(async signal => {
    const [settings, joinable] = await Promise.all([siteSettingsApi.signIn(signal), siteSettingsApi.groups(signal)])
    if (signal.aborted) return
    groups.value = joinable
    apply(settings)
  }, 'requestLoadFailed')
}

function save() {
  const current = saved.value
  const form = draft.value
  submitted.value = true
  if (!current || !form || !changed.value || domainsError.value) return
  return run(async signal => {
    const settings = await siteSettingsApi.saveSignIn({
      registration: form.registration, allowedDomains: domains.value, registrationGroupId: form.groupId || null,
    }, current.revision, signal)
    if (signal.aborted) return
    apply(settings)
    toast.success(i18n.t('siteSignInSaved'))
  }, 'commonSaveError')
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <PageHeader :title="i18n.t('siteSignInTitle')" :description="i18n.t('siteSignInIntro')" />
    <DiscardChangesGuard :dirty="changed" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!saved || failure?.status === 409" variant="outline" size="sm" :disabled="busy" @click="load">
        {{ i18n.t(saved ? 'commonReload' : 'commonRetry') }}
      </Button>
    </WorkspaceNotice>

    <LoadingState v-if="!saved && busy" />

    <SignInProviders v-if="saved" :providers="saved.providers" :redirect-uri="saved.redirectUri"
      @update:providers="changeProviders" @reload="load" />

    <form v-if="saved && draft" class="space-y-6" :aria-busy="busy" :aria-labelledby="`${id}-registration-heading`" novalidate @submit.prevent="save">
      <h2 :id="`${id}-registration-heading`" class="text-lg font-semibold">{{ i18n.t('siteSignInRegistrationHeading') }}</h2>
      <WorkspaceNotice v-if="!saved.providers.length" :text="i18n.t('siteSignInNoProviders')" />

      <Field orientation="horizontal" class="items-start rounded-lg border p-4">
        <FieldContent>
          <FieldLabel :for="`${id}-registration`">{{ i18n.t('siteSignInRegistration') }}</FieldLabel>
          <FieldDescription :id="`${id}-registration-hint`">{{ i18n.t('siteSignInRegistrationHint') }}</FieldDescription>
        </FieldContent>
        <Switch :id="`${id}-registration`" v-model="draft.registration" :disabled="busy" :aria-describedby="`${id}-registration-hint`" />
      </Field>

      <Field :data-invalid="(submitted && !!domainsError) || undefined">
        <FieldLabel :for="`${id}-domains`">{{ i18n.t('siteSignInDomains') }}</FieldLabel>
        <Textarea :id="`${id}-domains`" v-model="draft.domainsText" dir="ltr" rows="4" class="font-mono sm:max-w-md" :disabled="busy"
          autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="example.edu"
          :aria-invalid="submitted && !!domainsError" :aria-describedby="submitted && domainsError ? `${id}-domains-hint ${id}-domains-error` : `${id}-domains-hint`" />
        <FieldDescription :id="`${id}-domains-hint`">{{ i18n.t('siteSignInDomainsHint', { max: siteSignInLimits.domains }) }}</FieldDescription>
        <FieldError v-if="submitted && domainsError" :id="`${id}-domains-error`">{{ domainsError }}</FieldError>
      </Field>

      <Field>
        <FieldLabel :for="`${id}-group`">{{ i18n.t('siteSignInRegistrationGroup') }}</FieldLabel>
        <div class="sm:max-w-72">
          <NativeSelect :id="`${id}-group`" v-model="draft.groupId" class="w-full" :disabled="busy" :aria-describedby="`${id}-group-hint`">
            <NativeSelectOption value="">{{ i18n.t('siteSignInNoGroup') }}</NativeSelectOption>
            <NativeSelectOption v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}</NativeSelectOption>
          </NativeSelect>
        </div>
        <FieldDescription :id="`${id}-group-hint`">{{ i18n.t('siteSignInRegistrationGroupHint') }}</FieldDescription>
      </Field>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !changed">{{ i18n.t('siteSignInSave') }}</Button>
        <Button v-if="changed" type="button" variant="ghost" :disabled="busy" @click="discard">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </form>
  </section>
</template>
