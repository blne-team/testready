<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { Pencil, Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { newId, signInProviderCatalogue, signInProviderLimits, type SignInProviderSettings } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import CopyButton from '@/ui/CopyButton.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import { siteSettingsApi } from './api'

/**
 * The external OpenID Connect providers the site offers for signing in, with the redirect URI each provider's client
 * registers. A new provider is one of the catalogue's, whose issuer and email verification the site knows, or any other
 * provider the owner names by its issuer. A provider keeps its issuer: changing it means removing the provider and adding
 * it again. Its client secret is write-only; a change leaves it as stored unless the owner enters a new one.
 */
defineProps<{ redirectUri: string }>()
const providers = defineModel<SignInProviderSettings[]>('providers', { required: true })
const emit = defineEmits<{ reload: [] }>()

type ProviderChoice = keyof typeof signInProviderCatalogue | 'custom'
/** The choices for a new provider, in order, with what each covers. */
const choiceHints = {
  google: 'siteSignInGoogleHint',
  microsoft: 'siteSignInMicrosoftHint',
  custom: 'siteSignInCustomHint',
} as const satisfies Record<ProviderChoice, TextKey>
const choices = Object.keys(choiceHints) as ProviderChoice[]
const catalogueIssuers = new Set<string>(Object.values(signInProviderCatalogue).map(entry => entry.issuer))

const i18n = useI18nStore()
const id = useId()
const saving = useRequestTask()
const removing = useRequestTask()
const dialogOpen = ref(false)
const editing = shallowRef<SignInProviderSettings>()
const providerId = ref('')
const choice = ref<ProviderChoice>('custom')
/** The provider as the dialog starts from: the one being changed, or a new provider of the chosen kind. */
const initial = ref({ name: '', issuer: '', clientId: '', clientSecret: '', emailsVerified: false })
const { draft: form, dirty } = useDraft(initial)
const submitted = ref(false)

const atLimit = computed(() => providers.value.length >= signInProviderLimits.providers)
/** Whether the form's provider is one the owner declares by its issuer rather than one of the catalogue's. */
const custom = computed(() => editing.value ? !catalogueIssuers.has(editing.value.issuer) : choice.value === 'custom')
/** A new provider can be saved as chosen; a provider being changed, once something changed. */
const changed = computed(() => !editing.value || dirty.value)
const missing = computed(() => ({
  name: !form.value.name.trim(),
  issuer: !editing.value && custom.value && !form.value.issuer.trim(),
  clientId: !form.value.clientId.trim(),
  clientSecret: !editing.value && !form.value.clientSecret.trim(),
}))
const issuerUnreachable = computed(() => !editing.value && custom.value && saving.failure.value?.code === 'sign_in_provider_unreachable')

/** Whether the site already offers the catalogue provider `value`, which it can offer once. */
function offered(value: ProviderChoice) {
  return value !== 'custom' && providers.value.some(provider => provider.issuer === signInProviderCatalogue[value].issuer)
}

function choose(value: ProviderChoice) {
  choice.value = value
  const entry = value === 'custom' ? { name: '', issuer: '', emailsVerified: false } : signInProviderCatalogue[value]
  form.value = { ...form.value, name: entry.name, issuer: entry.issuer, emailsVerified: entry.emailsVerified }
}

/** Opens the dialog to change `provider`, or to add a provider (the first catalogue choice not offered yet) without one. */
function openDialog(provider?: SignInProviderSettings) {
  saving.message.value = null
  saving.failure.value = null
  editing.value = provider
  providerId.value = provider?.id ?? newId()
  submitted.value = false
  initial.value = provider
    ? { name: provider.name, issuer: provider.issuer, clientId: provider.clientId, clientSecret: '', emailsVerified: provider.emailsVerified }
    : { name: '', issuer: '', clientId: '', clientSecret: '', emailsVerified: false }
  if (!provider) choose(choices.find(value => !offered(value)) ?? 'custom')
  dialogOpen.value = true
}

function save() {
  const provider = editing.value
  const { name, issuer, clientId, clientSecret, emailsVerified } = form.value
  submitted.value = true
  if (!changed.value || Object.values(missing.value).some(Boolean)) return
  return saving.run(async signal => {
    const result = await siteSettingsApi.saveProvider(providerId.value, {
      name: name.trim(),
      issuer: issuer.trim(),
      clientId: clientId.trim(),
      clientSecret: clientSecret.trim() || null,
      emailsVerified,
      revision: provider?.revision ?? null,
    }, signal)
    if (signal.aborted) return
    providers.value = provider ? providers.value.map(row => row.id === result.id ? result : row) : [...providers.value, result]
    dialogOpen.value = false
    toast.success(i18n.t('siteSignInProviderSaved'))
  }, 'siteSignInProviderSaveError')
}

function reload() {
  dialogOpen.value = false
  emit('reload')
}

function remove(provider: SignInProviderSettings, done: () => void) {
  return removing.run(async signal => {
    await siteSettingsApi.removeProvider(provider.id, signal)
    if (signal.aborted) return
    done()
    providers.value = providers.value.filter(row => row.id !== provider.id)
    toast.success(i18n.t('siteSignInProviderRemoved'))
  }, 'siteSignInProviderRemoveError')
}
</script>

<template>
  <section class="space-y-3" :aria-labelledby="id">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0 space-y-1">
        <h2 :id="id" class="text-lg font-semibold">{{ i18n.t('siteSignInProvidersHeading') }}</h2>
        <p class="max-w-prose text-sm text-muted-foreground">{{ i18n.t('siteSignInProvidersHint') }}</p>
      </div>
      <Button type="button" :disabled="atLimit" @click="openDialog()">
        <Plus aria-hidden="true" />{{ i18n.t('siteSignInProviderAdd') }}
      </Button>
    </div>
    <Card class="gap-0 py-0">
      <CardContent class="grid gap-2 py-5">
        <h3 class="text-sm font-medium">{{ i18n.t('siteSignInRedirectUri') }}</h3>
        <div class="flex flex-wrap items-center gap-2">
          <code dir="ltr" class="min-w-0 flex-1 basis-48 select-all rounded-md bg-muted px-3 py-2 text-xs wrap-anywhere sm:text-sm">{{ redirectUri }}</code>
          <CopyButton :text="redirectUri" :label="i18n.t('siteSignInRedirectUriCopy')" />
        </div>
        <p class="text-sm text-muted-foreground">{{ i18n.t('siteSignInRedirectUriHint') }}</p>
      </CardContent>
      <CardContent v-if="!providers.length" class="border-t py-5 text-sm text-muted-foreground">
        {{ i18n.t('siteSignInProvidersEmpty') }}
      </CardContent>
      <ul v-else>
        <li v-for="provider in providers" :key="provider.id" class="border-t">
          <CardContent class="flex flex-wrap items-start justify-between gap-3 py-5">
            <div class="min-w-0 flex-1 basis-56 space-y-2">
              <h3 class="font-medium wrap-anywhere"><bdi>{{ provider.name }}</bdi></h3>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt class="text-muted-foreground">{{ i18n.t('siteSignInIssuer') }}</dt>
                <dd dir="ltr" class="text-start wrap-anywhere">{{ provider.issuer }}</dd>
                <dt class="text-muted-foreground">{{ i18n.t('siteSignInClientId') }}</dt>
                <dd dir="ltr" class="text-start wrap-anywhere">{{ provider.clientId }}</dd>
              </dl>
            </div>
            <div class="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" :disabled="removing.busy.value"
                :aria-label="i18n.t('siteSignInProviderEditTitle', { name: provider.name })" @click="openDialog(provider)">
                <Pencil aria-hidden="true" />{{ i18n.t('siteSignInProviderEdit') }}
              </Button>
              <ConfirmAction :title="i18n.t('siteSignInProviderRemoveTitle', { name: provider.name })"
                :description="i18n.t('siteSignInProviderRemoveDescription')" :confirm-label="i18n.t('siteSignInProviderRemove')"
                :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" destructive
                @update:open="open => open && (removing.message.value = null)" @confirm="done => remove(provider, done)">
                <Button type="button" variant="outline" size="sm" :disabled="removing.busy.value"
                  :aria-label="i18n.t('siteSignInProviderRemoveTitle', { name: provider.name })">
                  {{ i18n.t('siteSignInProviderRemove') }}
                </Button>
              </ConfirmAction>
            </div>
          </CardContent>
        </li>
      </ul>
      <CardContent v-if="atLimit" class="border-t py-5 text-sm text-muted-foreground">
        {{ i18n.t('siteSignInProvidersAtLimit', { n: signInProviderLimits.providers }) }}
      </CardContent>
    </Card>

    <Dialog :open="dialogOpen" @update:open="open => !open && !saving.busy.value && (dialogOpen = false)">
      <DialogContent class="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl" @escape-key-down="saving.busy.value && $event.preventDefault()">
        <form class="grid gap-6" :aria-busy="saving.busy.value" novalidate @submit.prevent="save">
          <DialogHeader>
            <DialogTitle class="wrap-anywhere">
              {{ editing ? i18n.t('siteSignInProviderEditTitle', { name: editing.name }) : i18n.t('siteSignInProviderAddTitle') }}
            </DialogTitle>
            <DialogDescription>{{ i18n.t('siteSignInProviderDialogHint') }}</DialogDescription>
          </DialogHeader>
          <fieldset class="grid min-w-0 gap-6" :disabled="saving.busy.value">
            <FieldSet v-if="!editing">
              <FieldLegend variant="label">{{ i18n.t('siteSignInProviderChoice') }}</FieldLegend>
              <RadioGroup :model-value="choice" @update:model-value="value => choose(value as ProviderChoice)">
                <Field v-for="value in choices" :key="value" orientation="horizontal" :data-disabled="offered(value) || undefined">
                  <RadioGroupItem :id="`${id}-choice-${value}`" :value="value" :disabled="offered(value)" :aria-describedby="`${id}-choice-${value}-hint`" />
                  <FieldContent>
                    <FieldLabel :for="`${id}-choice-${value}`">
                      {{ value === 'custom' ? i18n.t('siteSignInCustom') : signInProviderCatalogue[value].name }}
                    </FieldLabel>
                    <FieldDescription :id="`${id}-choice-${value}-hint`">{{ i18n.t(choiceHints[value]) }}</FieldDescription>
                  </FieldContent>
                </Field>
              </RadioGroup>
            </FieldSet>

            <Field :data-invalid="(submitted && missing.name) || undefined">
              <FieldLabel :for="`${id}-name`">{{ i18n.t('siteSignInProviderName') }}</FieldLabel>
              <Input :id="`${id}-name`" v-model="form.name" :maxlength="signInProviderLimits.nameChars" autocomplete="off"
                :aria-invalid="submitted && missing.name" :aria-describedby="`${id}-name-hint`" />
              <FieldDescription :id="`${id}-name-hint`">{{ i18n.t('siteSignInProviderNameHint') }}</FieldDescription>
              <FieldError v-if="submitted && missing.name">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>

            <Field v-if="editing">
              <FieldLabel :for="`${id}-issuer`">{{ i18n.t('siteSignInIssuer') }}</FieldLabel>
              <Input :id="`${id}-issuer`" :model-value="form.issuer" dir="ltr" readonly :aria-describedby="`${id}-issuer-hint`" />
              <FieldDescription :id="`${id}-issuer-hint`">{{ i18n.t('siteSignInIssuerFixed') }}</FieldDescription>
            </Field>
            <Field v-else-if="custom" :data-invalid="issuerUnreachable || (submitted && missing.issuer) || undefined">
              <FieldLabel :for="`${id}-issuer`">{{ i18n.t('siteSignInIssuer') }}</FieldLabel>
              <Input :id="`${id}-issuer`" v-model="form.issuer" type="url" dir="ltr" :maxlength="signInProviderLimits.issuerChars" autocomplete="off" autocapitalize="none" spellcheck="false"
                placeholder="https://" :aria-invalid="issuerUnreachable || (submitted && missing.issuer)"
                :aria-describedby="issuerUnreachable ? `${id}-issuer-hint ${id}-issuer-error` : `${id}-issuer-hint`" />
              <FieldDescription :id="`${id}-issuer-hint`">{{ i18n.t('siteSignInIssuerHint') }}</FieldDescription>
              <FieldError v-if="issuerUnreachable" :id="`${id}-issuer-error`">{{ i18n.t('siteSignInProviderUnreachable') }}</FieldError>
              <FieldError v-else-if="submitted && missing.issuer">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>

            <Field :data-invalid="(submitted && missing.clientId) || undefined">
              <FieldLabel :for="`${id}-client-id`">{{ i18n.t('siteSignInClientId') }}</FieldLabel>
              <Input :id="`${id}-client-id`" v-model="form.clientId" dir="ltr" :maxlength="signInProviderLimits.clientIdChars"
                autocomplete="off" autocapitalize="none" spellcheck="false" :aria-invalid="submitted && missing.clientId" />
              <FieldError v-if="submitted && missing.clientId">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>

            <Field :data-invalid="(submitted && missing.clientSecret) || undefined">
              <FieldLabel :for="`${id}-client-secret`">{{ i18n.t('siteSignInClientSecret') }}</FieldLabel>
              <Input :id="`${id}-client-secret`" v-model="form.clientSecret" type="password" dir="ltr" :aria-invalid="submitted && missing.clientSecret"
                :maxlength="signInProviderLimits.clientSecretChars" autocomplete="new-password" autocapitalize="none" spellcheck="false"
                :aria-describedby="editing ? `${id}-client-secret-hint` : undefined" />
              <FieldDescription v-if="editing" :id="`${id}-client-secret-hint`">{{ i18n.t('siteSignInClientSecretKeep') }}</FieldDescription>
              <FieldError v-if="submitted && missing.clientSecret">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>

            <Field v-if="custom" orientation="horizontal">
              <Checkbox :id="`${id}-verified`" v-model="form.emailsVerified" :aria-describedby="`${id}-verified-hint`" />
              <FieldContent>
                <FieldLabel :for="`${id}-verified`">{{ i18n.t('siteSignInEmailsVerified') }}</FieldLabel>
                <FieldDescription :id="`${id}-verified-hint`">{{ i18n.t('siteSignInEmailsVerifiedHint') }}</FieldDescription>
              </FieldContent>
            </Field>
          </fieldset>

          <WorkspaceNotice v-if="saving.message.value && !issuerUnreachable" tone="error" :text="i18n.t(saving.message.value)">
            <Button v-if="saving.failure.value?.status === 409" type="button" variant="outline" size="sm" @click="reload">
              {{ i18n.t('commonReload') }}
            </Button>
          </WorkspaceNotice>
          <DialogFooter>
            <DialogClose as-child>
              <Button type="button" variant="outline" :disabled="saving.busy.value">{{ i18n.t('commonCancel') }}</Button>
            </DialogClose>
            <Button type="submit" :disabled="saving.busy.value || !changed">
              <Spinner v-if="saving.busy.value" aria-hidden="true" />{{ i18n.t('siteSignInProviderSave') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
