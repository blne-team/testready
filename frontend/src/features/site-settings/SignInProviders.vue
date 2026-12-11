<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useId } from 'vue'
import { Copy, Pencil, Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { newId, signInProviderCatalogue, signInProviderLimits, type SignInProviderSettings } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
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
const props = defineProps<{ redirectUri: string }>()
const providers = defineModel<SignInProviderSettings[]>('providers', { required: true })
const emit = defineEmits<{ reload: [] }>()

type ProviderChoice = keyof typeof signInProviderCatalogue | 'custom'
/** The choices for a new provider, in order, with what each covers. */
const choiceHints = {
  google: 'siteSignInGoogleHint',
  microsoft: 'siteSignInMicrosoftHint',
  custom: 'siteSignInCustomHint',
} as const satisfies Record<ProviderChoice, MessageKey>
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
const form = reactive({ name: '', issuer: '', clientId: '', clientSecret: '', emailsVerified: false })

const atLimit = computed(() => providers.value.length >= signInProviderLimits.providers)
/** Whether the form's provider is one the owner declares by its issuer rather than one of the catalogue's. */
const custom = computed(() => editing.value ? !catalogueIssuers.has(editing.value.issuer) : choice.value === 'custom')
const changed = computed(() => {
  const provider = editing.value
  return !provider || form.name.trim() !== provider.name || form.clientId.trim() !== provider.clientId ||
    form.emailsVerified !== provider.emailsVerified || !!form.clientSecret.trim()
})
const issuerUnreachable = computed(() => !editing.value && custom.value && saving.failure.value?.code === 'sign_in_provider_unreachable')

/** Whether the site already offers the catalogue provider `value`, which it can offer once. */
function offered(value: ProviderChoice) {
  return value !== 'custom' && providers.value.some(provider => provider.issuer === signInProviderCatalogue[value].issuer)
}

function choose(value: ProviderChoice) {
  choice.value = value
  const entry = value === 'custom' ? { name: '', issuer: '', emailsVerified: false } : signInProviderCatalogue[value]
  Object.assign(form, { name: entry.name, issuer: entry.issuer, emailsVerified: entry.emailsVerified })
}

/** Opens the dialog to change `provider`, or to add a provider (the first catalogue choice not offered yet) without one. */
function openDialog(provider?: SignInProviderSettings) {
  saving.message.value = null
  saving.failure.value = null
  editing.value = provider
  providerId.value = provider?.id ?? newId()
  Object.assign(form, { clientId: provider?.clientId ?? '', clientSecret: '' })
  if (provider) Object.assign(form, { name: provider.name, issuer: provider.issuer, emailsVerified: provider.emailsVerified })
  else choose(choices.find(value => !offered(value)) ?? 'custom')
  dialogOpen.value = true
}

function save() {
  const provider = editing.value
  if (!changed.value) return
  return saving.run(async signal => {
    const result = await siteSettingsApi(signal).saveProvider(providerId.value, {
      name: form.name.trim(),
      issuer: form.issuer.trim(),
      clientId: form.clientId.trim(),
      clientSecret: form.clientSecret.trim() || null,
      emailsVerified: form.emailsVerified,
      revision: provider?.revision ?? null,
    })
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
    await siteSettingsApi(signal).removeProvider(provider.id)
    if (signal.aborted) return
    done()
    providers.value = providers.value.filter(row => row.id !== provider.id)
    toast.success(i18n.t('siteSignInProviderRemoved'))
  }, 'siteSignInProviderRemoveError')
}

async function copyRedirectUri() {
  try {
    await navigator.clipboard.writeText(props.redirectUri)
    toast.success(i18n.t('siteSignInRedirectUriCopied'))
  } catch {
    toast.error(i18n.t('siteSignInRedirectUriCopyError'))
  }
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
          <Button type="button" variant="outline" size="sm" @click="copyRedirectUri">
            <Copy aria-hidden="true" />{{ i18n.t('siteSignInRedirectUriCopy') }}
          </Button>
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
        <form class="grid gap-6" :aria-busy="saving.busy.value" @submit.prevent="save">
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

            <Field>
              <FieldLabel :for="`${id}-name`">{{ i18n.t('siteSignInProviderName') }}</FieldLabel>
              <Input :id="`${id}-name`" v-model="form.name" required :maxlength="signInProviderLimits.nameChars" autocomplete="off"
                :aria-describedby="`${id}-name-hint`" />
              <FieldDescription :id="`${id}-name-hint`">{{ i18n.t('siteSignInProviderNameHint') }}</FieldDescription>
            </Field>

            <Field v-if="editing">
              <FieldLabel :for="`${id}-issuer`">{{ i18n.t('siteSignInIssuer') }}</FieldLabel>
              <Input :id="`${id}-issuer`" :model-value="form.issuer" dir="ltr" readonly :aria-describedby="`${id}-issuer-hint`" />
              <FieldDescription :id="`${id}-issuer-hint`">{{ i18n.t('siteSignInIssuerFixed') }}</FieldDescription>
            </Field>
            <Field v-else-if="custom" :data-invalid="issuerUnreachable || undefined">
              <FieldLabel :for="`${id}-issuer`">{{ i18n.t('siteSignInIssuer') }}</FieldLabel>
              <Input :id="`${id}-issuer`" v-model="form.issuer" type="url" dir="ltr" required :maxlength="signInProviderLimits.issuerChars" autocomplete="off" autocapitalize="none" spellcheck="false"
                placeholder="https://" :aria-invalid="issuerUnreachable"
                :aria-describedby="issuerUnreachable ? `${id}-issuer-hint ${id}-issuer-error` : `${id}-issuer-hint`" />
              <FieldDescription :id="`${id}-issuer-hint`">{{ i18n.t('siteSignInIssuerHint') }}</FieldDescription>
              <FieldError v-if="issuerUnreachable" :id="`${id}-issuer-error`">{{ i18n.t('siteSignInProviderUnreachable') }}</FieldError>
            </Field>

            <Field>
              <FieldLabel :for="`${id}-client-id`">{{ i18n.t('siteSignInClientId') }}</FieldLabel>
              <Input :id="`${id}-client-id`" v-model="form.clientId" dir="ltr" required :maxlength="signInProviderLimits.clientIdChars"
                autocomplete="off" autocapitalize="none" spellcheck="false" />
            </Field>

            <Field>
              <FieldLabel :for="`${id}-client-secret`">{{ i18n.t('siteSignInClientSecret') }}</FieldLabel>
              <Input :id="`${id}-client-secret`" v-model="form.clientSecret" type="password" dir="ltr" :required="!editing"
                :maxlength="signInProviderLimits.clientSecretChars" autocomplete="new-password" autocapitalize="none" spellcheck="false"
                :aria-describedby="editing ? `${id}-client-secret-hint` : undefined" />
              <FieldDescription v-if="editing" :id="`${id}-client-secret-hint`">{{ i18n.t('siteSignInClientSecretKeep') }}</FieldDescription>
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
            <Button v-if="saving.failure.value?.code === 'management_conflict'" type="button" variant="outline" size="sm" @click="reload">
              {{ i18n.t('workspaceAiReload') }}
            </Button>
          </WorkspaceNotice>
          <DialogFooter>
            <Button type="submit" :disabled="saving.busy.value || !changed">
              <Spinner v-if="saving.busy.value" aria-hidden="true" />{{ i18n.t('siteSignInProviderSave') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
