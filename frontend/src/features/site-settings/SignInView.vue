<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { emailDomainPattern, siteSignInLimits, type SignInProviderSettings, type SiteSignInSettings } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Skeleton } from '@/ui/components/skeleton'
import { Switch } from '@/ui/components/switch'
import { Textarea } from '@/ui/components/textarea'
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
const session = useHostedSession()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const saved = ref<SiteSignInSettings>()
const registration = ref(false)
const domainsText = ref('')
/** The group a registered account joins; the empty string for none. */
const groupId = ref('')

/** The domains entered, one per line: trimmed, lowercase and distinct, in the order written. */
const domains = computed(() => [...new Set(domainsText.value.split('\n').map(line => line.trim().toLowerCase()).filter(Boolean))])
const domainsError = computed(() => {
  const invalid = domains.value.find(domain => !emailDomainPattern.test(domain))
  if (invalid) return i18n.t('siteSignInDomainInvalid', { domain: invalid })
  if (domains.value.length > siteSignInLimits.domains) return i18n.t('siteSignInDomainsTooMany', { max: siteSignInLimits.domains })
  return undefined
})
const changed = computed(() => !!saved.value && (saved.value.registration !== registration.value ||
  (saved.value.registrationGroupId ?? '') !== groupId.value ||
  saved.value.allowedDomains.length !== domains.value.length || saved.value.allowedDomains.some(domain => !domains.value.includes(domain))))

function apply(settings: SiteSignInSettings) {
  saved.value = settings
  registration.value = settings.registration
  domainsText.value = settings.allowedDomains.join('\n')
  groupId.value = settings.registrationGroupId ?? ''
  share(settings)
}

function share(settings: SiteSignInSettings) {
  session.applySiteSignIn({
    registration: settings.registration,
    allowedDomains: settings.allowedDomains,
    providers: settings.providers.map(provider => ({ id: provider.id, name: provider.name })),
  })
}

function changeProviders(providers: SignInProviderSettings[]) {
  if (!saved.value) return
  saved.value = { ...saved.value, providers }
  share(saved.value)
}

function load() {
  return run(async signal => {
    const settings = await siteSettingsApi(signal).signIn()
    if (signal.aborted) return
    apply(settings)
  }, 'requestLoadFailed')
}

function save() {
  const current = saved.value
  if (!current || !changed.value || domainsError.value) return
  return run(async signal => {
    const settings = await siteSettingsApi(signal).saveSignIn({
      registration: registration.value, allowedDomains: domains.value, registrationGroupId: groupId.value || null,
    }, current.revision)
    if (signal.aborted) return
    apply(settings)
    toast.success(i18n.t('siteSignInSaved'))
  }, 'workspaceAiSaveError')
}

onMounted(load)
</script>

<template>
  <section class="mx-auto w-full max-w-3xl space-y-8">
    <PageHeader :title="i18n.t('siteSignInTitle')" :description="i18n.t('siteSignInIntro')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!saved || failure?.status === 409" variant="outline" size="sm" :disabled="busy" @click="load">
        {{ i18n.t(saved ? 'workspaceAiReload' : 'savedRetry') }}
      </Button>
    </WorkspaceNotice>

    <div v-if="!saved && busy" class="space-y-3" role="status" :aria-label="i18n.t('savedLoading')">
      <Skeleton v-for="row in 2" :key="row" class="h-20 w-full" />
    </div>

    <SignInProviders v-if="saved" :providers="saved.providers" :redirect-uri="saved.redirectUri"
      @update:providers="changeProviders" @reload="load" />

    <form v-if="saved" class="space-y-6" :aria-busy="busy" :aria-labelledby="`${id}-registration-heading`" @submit.prevent="save">
      <h2 :id="`${id}-registration-heading`" class="text-lg font-semibold">{{ i18n.t('siteSignInRegistrationHeading') }}</h2>
      <WorkspaceNotice v-if="!saved.providers.length" :text="i18n.t('siteSignInNoProviders')" />

      <Field orientation="horizontal" class="items-start rounded-lg border p-4">
        <FieldContent>
          <FieldLabel :for="`${id}-registration`">{{ i18n.t('siteSignInRegistration') }}</FieldLabel>
          <FieldDescription :id="`${id}-registration-hint`">{{ i18n.t('siteSignInRegistrationHint') }}</FieldDescription>
        </FieldContent>
        <Switch :id="`${id}-registration`" v-model="registration" :disabled="busy" :aria-describedby="`${id}-registration-hint`" />
      </Field>

      <Field :data-invalid="!!domainsError || undefined">
        <FieldLabel :for="`${id}-domains`">{{ i18n.t('siteSignInDomains') }}</FieldLabel>
        <Textarea :id="`${id}-domains`" v-model="domainsText" dir="ltr" rows="4" class="font-mono sm:max-w-md" :disabled="busy"
          autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="example.edu"
          :aria-invalid="!!domainsError" :aria-describedby="domainsError ? `${id}-domains-hint ${id}-domains-error` : `${id}-domains-hint`" />
        <FieldDescription :id="`${id}-domains-hint`">{{ i18n.t('siteSignInDomainsHint', { max: siteSignInLimits.domains }) }}</FieldDescription>
        <FieldError v-if="domainsError" :id="`${id}-domains-error`">{{ domainsError }}</FieldError>
      </Field>

      <Field>
        <FieldLabel :for="`${id}-group`">{{ i18n.t('siteSignInRegistrationGroup') }}</FieldLabel>
        <div class="sm:max-w-72">
          <NativeSelect :id="`${id}-group`" v-model="groupId" class="w-full" :disabled="busy" :aria-describedby="`${id}-group-hint`">
            <NativeSelectOption value="">{{ i18n.t('siteSignInNoGroup') }}</NativeSelectOption>
            <NativeSelectOption v-for="group in saved.groups" :key="group.id" :value="group.id">{{ group.name }}</NativeSelectOption>
          </NativeSelect>
        </div>
        <FieldDescription :id="`${id}-group-hint`">{{ i18n.t('siteSignInRegistrationGroupHint') }}</FieldDescription>
      </Field>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !changed || !!domainsError">{{ i18n.t('siteSignInSave') }}</Button>
        <Button v-if="changed" type="button" variant="ghost" :disabled="busy" @click="apply(saved)">{{ i18n.t('siteSignInDiscard') }}</Button>
      </div>
    </form>
  </section>
</template>
