<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { useRouter } from 'vue-router'
import { Pencil, Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { startRegistration } from '@simplewebauthn/browser'
import { passkeyLimits, type LinkedIdentity, type Passkey } from '@testready/shared'
import { usePasskeyTask } from '@/app/sign-in/passkeys'
import ProviderButtons from '@/app/sign-in/ProviderButtons.vue'
import { useSession } from '@/app/access/session'
import { useRequestTask } from '@/app/requests/useRequestTask'
import PageSection from '@/ui/page/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import { accountApi } from '../api'

/**
 * The ways the signed-in account signs in. Its passkeys, oldest first: when each was created and last used, whether it
 * syncs across the person's devices, renaming and removing it, and adding a passkey on this device. Then, when the site
 * offers external providers or the account has linked one, its linked provider accounts with unlinking, and a button to
 * link each offered provider not linked yet. The account's last sign-in method, of either kind, cannot be removed.
 * Settings reads the lists, with the account's agents, in one request.
 */
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const id = useId()
const passkeys = defineModel<Passkey[]>('passkeys', { required: true })
const identities = defineModel<LinkedIdentity[]>('identities', { required: true })
const adding = usePasskeyTask()
const renameTask = useRequestTask()
const removing = useRequestTask()
const unlinking = useRequestTask()
const newName = ref('')
const renaming = shallowRef<Passkey>()
const renameDraft = ref('')
const atLimit = computed(() => passkeys.value.length >= passkeyLimits.perAccount)
const onlyOne = computed(() => passkeys.value.length + identities.value.length === 1)
const showLinked = computed(() => session.providers.length > 0 || identities.value.length > 0)
const unlinked = computed(() => session.providers.filter(provider => !identities.value.some(identity => identity.providerId === provider.id)))
/** Settings' sign-in methods, where linking a provider account comes back to. */
const returnTo = router.resolve({ name: 'settings', hash: '#sign-in' }).fullPath

function add() {
  const name = newName.value.trim()
  if (!name || atLimit.value) return
  return adding.run(async signal => {
    const optionsJSON = await accountApi.passkeyOptions(signal)
    if (signal.aborted) return
    const credential = await startRegistration({ optionsJSON })
    if (signal.aborted) return
    const passkey = await accountApi.addPasskey({ name, credential }, signal)
    if (signal.aborted) return
    passkeys.value = [...passkeys.value, passkey]
    newName.value = ''
    toast.success(i18n.t('settingsPasskeyAdded'))
  }, 'settingsPasskeyAddError')
}

function openRename(passkey: Passkey) {
  renameTask.message.value = null
  renameDraft.value = passkey.name
  renaming.value = passkey
}

function rename() {
  const passkey = renaming.value
  const name = renameDraft.value.trim()
  if (!passkey || !name || name === passkey.name) return
  return renameTask.run(async signal => {
    await accountApi.renamePasskey(passkey.id, name, signal)
    if (signal.aborted) return
    passkeys.value = passkeys.value.map(row => row.id === passkey.id ? { ...row, name } : row)
    renaming.value = undefined
    toast.success(i18n.t('settingsPasskeyRenamed'))
  }, 'settingsPasskeyRenameError')
}

function remove(passkey: Passkey, done: () => void) {
  return removing.run(async signal => {
    await accountApi.removePasskey(passkey.id, signal)
    if (signal.aborted) return
    done()
    passkeys.value = passkeys.value.filter(row => row.id !== passkey.id)
    toast.success(i18n.t('settingsPasskeyRemoved'))
  }, 'settingsPasskeyRemoveError')
}

function unlink(identity: LinkedIdentity, done: () => void) {
  return unlinking.run(async signal => {
    await accountApi.unlinkIdentity(identity.id, signal)
    if (signal.aborted) return
    done()
    identities.value = identities.value.filter(row => row.id !== identity.id)
    toast.success(i18n.t('settingsIdentityUnlinked'))
  }, 'settingsIdentityUnlinkError')
}

</script>

<template>
  <PageSection id="sign-in" class="scroll-mt-[calc(var(--site-header-height)+1rem)]" :title="i18n.t('settingsSignInHeading')">
    <Card class="gap-0 py-0">
      <CardContent class="grid gap-1 py-5 text-sm">
        <h3 class="font-medium">{{ i18n.t('settingsPasskeysHeading') }}</h3>
        <p class="text-muted-foreground">{{ i18n.t('settingsPasskeysHint') }}</p>
      </CardContent>
      <ul v-if="passkeys.length">
        <li v-for="passkey in passkeys" :key="passkey.id" class="border-t">
          <CardContent class="flex flex-wrap items-start justify-between gap-3 py-5">
            <div class="flex min-w-0 flex-1 basis-56 gap-3">
              <domain.passkey class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div class="min-w-0 space-y-2">
                <h4 class="flex flex-wrap items-center gap-2 font-medium wrap-anywhere">
                  <bdi>{{ passkey.name }}</bdi>
                  <Badge v-if="passkey.backedUp" variant="secondary">{{ i18n.t('settingsPasskeySynced') }}</Badge>
                </h4>
                <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt class="text-muted-foreground">{{ i18n.t('settingsPasskeyCreated') }}</dt>
                  <dd><time :datetime="new Date(passkey.createdAt).toISOString()">{{ i18n.d(passkey.createdAt, 'dateTime') }}</time></dd>
                  <dt class="text-muted-foreground">{{ i18n.t('settingsPasskeyLastUsed') }}</dt>
                  <dd>
                    <time v-if="passkey.lastUsedAt !== null" :datetime="new Date(passkey.lastUsedAt).toISOString()">{{ i18n.d(passkey.lastUsedAt, 'dateTime') }}</time>
                    <template v-else>{{ i18n.t('settingsPasskeyNeverUsed') }}</template>
                  </dd>
                </dl>
                <p v-if="onlyOne" class="text-sm text-muted-foreground">{{ i18n.t('settingsSignInOnlyOne') }}</p>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" :disabled="removing.busy.value" :aria-label="i18n.t('settingsPasskeyRenameNamed', { name: passkey.name })"
                @click="openRename(passkey)">
                <Pencil aria-hidden="true" />{{ i18n.t('settingsPasskeyRename') }}
              </Button>
              <ConfirmAction :title="i18n.t('settingsPasskeyRemoveTitle', { name: passkey.name })"
                :description="i18n.t('settingsPasskeyRemoveDescription')" :confirm-label="i18n.t('settingsPasskeyRemove')"
                :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" destructive
                @update:open="open => open && (removing.message.value = null)" @confirm="done => remove(passkey, done)">
                <Button variant="outline" size="sm" :disabled="removing.busy.value || onlyOne"
                  :aria-label="i18n.t('settingsPasskeyRemoveTitle', { name: passkey.name })">
                  {{ i18n.t('settingsPasskeyRemove') }}
                </Button>
              </ConfirmAction>
            </div>
          </CardContent>
        </li>
      </ul>
      <CardContent class="border-t py-5">
        <p v-if="atLimit" class="text-sm text-muted-foreground">{{ i18n.t('settingsPasskeyAtLimit', { passkeys: i18n.t('settingsPasskeyCount', passkeyLimits.perAccount) }) }}</p>
        <form v-else class="grid gap-3" @submit.prevent="add">
          <Field>
            <FieldLabel :for="`${id}-new`">{{ i18n.t('settingsPasskeyAddLabel') }}</FieldLabel>
            <div class="flex flex-wrap gap-2">
              <Input :id="`${id}-new`" v-model="newName" class="min-w-0 flex-1 basis-48" :maxlength="passkeyLimits.name" required
                autocomplete="off" :disabled="adding.busy.value" :aria-describedby="`${id}-new-hint`" />
              <Button type="submit" variant="outline" :disabled="adding.busy.value || !newName.trim()">
                <Spinner v-if="adding.busy.value" /><Plus v-else aria-hidden="true" />{{ i18n.t('settingsPasskeyAdd') }}
              </Button>
            </div>
            <FieldDescription :id="`${id}-new-hint`">{{ i18n.t('passkeyNameHint') }}</FieldDescription>
          </Field>
          <WorkspaceNotice v-if="adding.message.value" tone="error" :text="i18n.t(adding.message.value)" />
          <WorkspaceNotice v-else-if="adding.notice.value" :text="i18n.t(adding.notice.value)" />
        </form>
      </CardContent>
    </Card>

    <Card v-if="showLinked" class="gap-0 py-0">
      <CardContent class="grid gap-1 py-5 text-sm">
        <h3 class="font-medium">{{ i18n.t('settingsIdentitiesHeading') }}</h3>
        <p class="text-muted-foreground">{{ i18n.t('settingsIdentitiesHint') }}</p>
      </CardContent>
      <ul v-if="identities.length">
        <li v-for="identity in identities" :key="identity.id" class="border-t">
          <CardContent class="flex flex-wrap items-start justify-between gap-3 py-5">
            <div class="flex min-w-0 flex-1 basis-56 gap-3">
              <domain.linkedIdentity class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div class="min-w-0 space-y-2">
                <h4 class="font-medium wrap-anywhere"><bdi>{{ identity.provider }}</bdi></h4>
                <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <template v-if="identity.email">
                    <dt class="text-muted-foreground">{{ i18n.t('settingsIdentityEmail') }}</dt>
                    <dd class="wrap-anywhere"><bdi>{{ identity.email }}</bdi></dd>
                  </template>
                  <dt class="text-muted-foreground">{{ i18n.t('settingsIdentityLinked') }}</dt>
                  <dd><time :datetime="new Date(identity.createdAt).toISOString()">{{ i18n.d(identity.createdAt, 'dateTime') }}</time></dd>
                  <dt class="text-muted-foreground">{{ i18n.t('settingsPasskeyLastUsed') }}</dt>
                  <dd>
                    <time v-if="identity.lastUsedAt !== null" :datetime="new Date(identity.lastUsedAt).toISOString()">{{ i18n.d(identity.lastUsedAt, 'dateTime') }}</time>
                    <template v-else>{{ i18n.t('settingsPasskeyNeverUsed') }}</template>
                  </dd>
                </dl>
                <p v-if="onlyOne" class="text-sm text-muted-foreground">{{ i18n.t('settingsSignInOnlyOne') }}</p>
              </div>
            </div>
            <ConfirmAction :title="i18n.t('settingsIdentityUnlinkTitle', { name: identity.provider })"
              :target="identity.email ?? undefined" :description="i18n.t('settingsIdentityUnlinkDescription')"
              :confirm-label="i18n.t('settingsIdentityUnlink')" :busy="unlinking.busy.value"
              :error="unlinking.message.value && i18n.t(unlinking.message.value)" destructive
              @update:open="open => open && (unlinking.message.value = null)" @confirm="done => unlink(identity, done)">
              <Button variant="outline" size="sm" :disabled="unlinking.busy.value || onlyOne"
                :aria-label="i18n.t('settingsIdentityUnlinkTitle', { name: identity.provider })">
                {{ i18n.t('settingsIdentityUnlink') }}
              </Button>
            </ConfirmAction>
          </CardContent>
        </li>
      </ul>
      <CardContent v-if="unlinked.length" class="border-t py-5">
        <ProviderButtons purpose="link" :return-to="returnTo" label="settingsIdentityLink" :providers="unlinked" />
      </CardContent>
    </Card>

    <Dialog :open="!!renaming" @update:open="open => !open && !renameTask.busy.value && (renaming = undefined)">
      <DialogContent class="sm:max-w-md" @escape-key-down="renameTask.busy.value && $event.preventDefault()">
        <form class="grid gap-6" @submit.prevent="rename">
          <DialogHeader>
            <DialogTitle>{{ i18n.t('settingsPasskeyRenameTitle') }}</DialogTitle>
            <DialogDescription>{{ i18n.t('passkeyNameHint') }}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel :for="`${id}-rename`">{{ i18n.t('passkeyName') }}</FieldLabel>
            <Input :id="`${id}-rename`" v-model="renameDraft" :maxlength="passkeyLimits.name" required autocomplete="off" :disabled="renameTask.busy.value" />
          </Field>
          <WorkspaceNotice v-if="renameTask.message.value" tone="error" :text="i18n.t(renameTask.message.value)" />
          <DialogFooter>
            <Button type="button" variant="outline" :disabled="renameTask.busy.value" @click="renaming = undefined">{{ i18n.t('commonCancel') }}</Button>
            <Button type="submit" :disabled="renameTask.busy.value || !renameDraft.trim() || renameDraft.trim() === renaming?.name">
              <Spinner v-if="renameTask.busy.value" aria-hidden="true" />{{ i18n.t('settingsPasskeyRename') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </PageSection>
</template>
