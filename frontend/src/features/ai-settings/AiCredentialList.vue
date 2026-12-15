<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiFieldLimits, allowsAiEndpoint, type AiCredential, type HostedAiSettingsView } from '@testready/shared'
import { aiEndpointLabel } from './endpointLabel'
import PageHeader from '@/ui/PageHeader.vue'
import AiAddKeyDialog from './AiAddKeyDialog.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Empty, EmptyDescription, EmptyHeader } from '@/ui/components/empty'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { aiApi } from './api'
import { mediaLabels } from '@/app/mediaLabels'

/**
 * The provider keys the site stores: each named for its endpoint and sealed on the server, never shown again. Editors add
 * keys, replace one (verified with every profile and audio capability that uses it) and delete one that nothing uses.
 */
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const policy = computed(() => props.snapshot.endpointPolicy)
/** The key the replace dialog names: kept while the dialog closes, so it names the key until it is gone. */
const replacing = ref<AiCredential>()
const replaceOpen = ref(false)
const apiKey = ref('')
const submitted = ref(false)
/** What uses each key: the names of its profiles and media capabilities. */
const uses = computed(() => new Map(props.snapshot.credentials.map(key => [key.id, [
  ...props.snapshot.profiles.filter(profile => profile.credentialId === key.id).map(profile => profile.name),
  ...props.snapshot.media.filter(setting => setting.credentialId === key.id).map(setting => i18n.t(mediaLabels[setting.capability])),
]])))

function startReplacement(key: AiCredential) {
  apiKey.value = ''
  submitted.value = false
  message.value = null
  replacing.value = key
  replaceOpen.value = true
}

function replaceKey(done: () => void) {
  submitted.value = true
  const key = replacing.value
  if (!key || !apiKey.value) return
  return run(async signal => {
    const view = await aiApi.rotateCredential(key.id, { revision: props.snapshot.revision, apiKey: apiKey.value }, signal)
    if (signal.aborted) return
    done()
    emit('saved', view)
    toast.success(i18n.t('workspaceAiKeyRotated'))
  }, 'workspaceAiSaveError')
}

function deleteKey(key: AiCredential, done: () => void) {
  return run(async signal => {
    const view = await aiApi.deleteCredential(key.id, props.snapshot.revision, signal)
    if (signal.aborted) return
    done()
    emit('saved', view)
    toast.success(i18n.t('workspaceAiKeyDeleted'))
  }, 'workspaceAiSaveError')
}

const error = computed(() => message.value && i18n.t(message.value))
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('workspaceAiKeys')" :description="i18n.t('workspaceAiKeysIntro')">
      <AiAddKeyDialog v-if="canEdit" :snapshot="snapshot" @saved="emit('saved', $event)" @reload="emit('reload')" />
    </PageHeader>
    <ul v-if="snapshot.credentials.length" class="@container divide-y border-y">
      <li v-for="key in snapshot.credentials" :key="key.id" class="grid min-w-0 gap-3 py-4 text-sm @2xl:grid-cols-[1fr_1fr_auto] @2xl:items-center">
        <div class="grid min-w-0 gap-1 wrap-anywhere">
          <span class="flex items-center gap-2 font-medium"><domain.aiKey class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><bdi>{{ key.name }}</bdi></span>
          <span v-if="aiEndpointLabel(key.endpoint) !== key.endpoint">{{ aiEndpointLabel(key.endpoint) }}</span>
          <bdi class="text-muted-foreground">{{ key.endpoint }}</bdi>
          <Badge v-if="!allowsAiEndpoint(policy, key.endpoint)" variant="destructive">{{ i18n.t('workspaceAiEndpointUnapproved') }}</Badge>
        </div>
        <div class="grid min-w-0 gap-1 wrap-anywhere">
          <span class="text-muted-foreground">{{ i18n.t('workspaceAiUsage') }}</span>
          {{ uses.get(key.id)?.length ? i18n.formatList(uses.get(key.id)!, 'conjunction') : i18n.t('workspaceAiKeyUnused') }}
        </div>
        <div v-if="canEdit" class="flex flex-wrap gap-1">
          <Button variant="outline" size="sm" type="button" :disabled="busy" @click="startReplacement(key)">{{ i18n.t('workspaceAiRotateKey') }}</Button>
          <ConfirmAction v-if="!uses.get(key.id)?.length" :title="i18n.t('workspaceAiDeleteKey')" :target="key.name"
            :description="i18n.t('workspaceAiDeleteKeyEffect')" :confirm-label="i18n.t('workspaceAiDeleteKey')" destructive
            :busy="busy" :error="error" @update:open="value => value && (message = null)" @confirm="done => deleteKey(key, done)">
            <Button variant="ghost" size="sm" type="button" class="text-destructive" :disabled="busy">{{ i18n.t('workspaceAiDeleteKey') }}</Button>
          </ConfirmAction>
        </div>
      </li>
    </ul>
    <Empty v-else class="border"><EmptyHeader><EmptyDescription>{{ i18n.t('workspaceAiNoKeys') }}</EmptyDescription></EmptyHeader></Empty>

    <Dialog v-model:open="replaceOpen">
      <DialogContent class="sm:max-w-md" @escape-key-down="busy && $event.preventDefault()">
        <form class="grid gap-6" novalidate :aria-busy="busy" @submit.prevent="replaceKey(() => { replaceOpen = false })">
          <DialogHeader>
            <DialogTitle>{{ i18n.t('workspaceAiRotateKey') }}</DialogTitle>
            <DialogDescription v-if="replacing">{{ i18n.t('workspaceAiRotateKeyHint', { name: replacing.name }) }}</DialogDescription>
          </DialogHeader>
          <Field :data-invalid="(submitted && !apiKey) || undefined">
            <FieldLabel :for="id + '-replacement'">{{ i18n.t('workspaceAiNewKeyValue') }}</FieldLabel>
            <Input :id="id + '-replacement'" :model-value="apiKey" type="password" :maxlength="aiFieldLimits.apiKeyChars" autocomplete="new-password"
              spellcheck="false" autocapitalize="off" :disabled="busy" :aria-invalid="submitted && !apiKey" @update:model-value="apiKey = String($event).trim()" />
            <FieldError v-if="submitted && !apiKey">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <WorkspaceNotice v-if="error" tone="error" :text="error">
            <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
          </WorkspaceNotice>
          <DialogFooter>
            <DialogClose as-child><Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button></DialogClose>
            <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('workspaceAiVerifyAndRotate') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
