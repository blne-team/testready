<script setup lang="ts">
import { ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { Plus } from '@lucide/vue'
import { aiFieldLimits, type AiConfiguration, type AiCredential } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import MovingList from '@/ui/lists/MovingList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import AddKeyDialog from './AddKeyDialog.vue'
import { aiApi } from '../api'
import { addressName, usesOf } from '../names'
import { useAiChange } from '../useAi'

/** The keys the organization entered: what each is for, replacing one, and deleting one nothing uses. */
const props = defineProps<{ ai: AiConfiguration }>()
const i18n = useI18nStore()
const id = useId()
const locked = !useOrganization().may('ai.config.write')
const change = useAiChange()

/** The key being replaced, kept while its dialog closes so that it still names it. */
const replaced = ref<AiCredential>()
const open = ref(false)
const apiKey = ref('')
const submitted = ref(false)
const replacing = useSave(({ key, value }: { key: AiCredential; value: string }, signal) => change((revision, abort) => aiApi.replaceKey(key.id, { apiKey: value, revision }, abort), signal), {
  onSaved() {
    open.value = false
    toast.success(i18n.t('workspaceAiKeyRotated'))
  }, fallback: 'workspaceAiProviderError',
})
function begin(key: AiCredential) {
  replaced.value = key
  apiKey.value = ''
  submitted.value = false
  replacing.clear()
  open.value = true
}
function replace() {
  submitted.value = true
  if (apiKey.value.trim()) replacing.save({ key: replaced.value!, value: apiKey.value.trim() })
}
const removing = useSave(({ key }: { key: AiCredential; close: () => void }, signal) => change((revision, abort) => aiApi.deleteKey(key.id, revision, abort), signal, ai => usesOf(i18n, ai, key)), {
  onSaved(_answer, { close }) {
    close()
    toast.success(i18n.t('workspaceAiKeyDeleted'))
  },
})
const usedBy = (key: AiCredential) => usesOf(i18n, props.ai, key)
</script>

<template>
  <div class="grid gap-4">
    <p class="text-sm text-muted-foreground">{{ i18n.t('aiKeySafe') }}</p>
    <MovingList v-if="ai.credentials.length">
      <li v-for="key in ai.credentials" :key="key.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
        <span class="grid min-w-0 flex-1 basis-48">
          <span class="font-medium wrap-anywhere"><bdi>{{ key.name }}</bdi></span>
          <span class="text-sm text-muted-foreground wrap-anywhere">{{ [addressName(key.endpoint), usedBy(key).length ? i18n.t('aiKeyUsedBy', { names: i18n.formatList(usedBy(key), 'conjunction') }) : i18n.t('workspaceAiKeyUnused')].join(' · ') }}</span>
        </span>
        <span v-if="!locked" class="flex">
          <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="`${i18n.t('workspaceAiRotateKey')} · ${key.name}`" @click="begin(key)">{{ i18n.t('workspaceAiRotateKey') }}</Button>
          <ConfirmAction v-if="!usedBy(key).length" destructive :title="i18n.t('workspaceAiDeleteKey')" :target="key.name" :description="i18n.t('workspaceAiDeleteKeyEffect')" :confirm-label="i18n.t('workspaceAiDeleteKey')"
            :busy="removing.busy.value" :error="removing.message.value && i18n.t(removing.message.value)" @confirm="close => removing.save({ key, close })">
            <Button type="button" variant="ghost" size="sm" class="text-destructive pointer-coarse:h-11" :aria-label="`${i18n.t('workspaceAiDeleteKey')} · ${key.name}`">{{ i18n.t('workspaceAiDeleteKey') }}</Button>
          </ConfirmAction>
        </span>
      </li>
    </MovingList>
    <AddKeyDialog v-if="!locked" :ai="ai"><Button type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11"><Plus aria-hidden="true" />{{ i18n.t('workspaceAiAddKey') }}</Button></AddKeyDialog>

    <Dialog v-model:open="open">
      <DialogContent class="sm:max-w-md">
        <form class="grid gap-5" novalidate @submit.prevent="replace">
          <DialogHeader>
            <DialogTitle>{{ i18n.t('workspaceAiRotateKey') }}</DialogTitle>
            <DialogDescription>{{ i18n.t('workspaceAiRotateKeyHint', { name: replaced?.name ?? '' }) }}</DialogDescription>
          </DialogHeader>
          <Field :data-invalid="(submitted && !apiKey.trim()) || undefined">
            <FieldLabel :for="`${id}-new`">{{ i18n.t('workspaceAiNewKeyValue') }}</FieldLabel>
            <Input :id="`${id}-new`" v-model="apiKey" dir="ltr" type="password" autocomplete="off" data-1p-ignore :maxlength="aiFieldLimits.apiKeyChars" :disabled="replacing.busy.value" :aria-invalid="submitted && !apiKey.trim()" />
            <FieldError v-if="submitted && !apiKey.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <WorkspaceNotice v-if="replacing.message.value" tone="error" :text="i18n.t(replacing.message.value)" />
          <DialogFooter><Button type="submit" :disabled="replacing.busy.value"><Spinner v-if="replacing.busy.value" aria-hidden="true" />{{ i18n.t('workspaceAiVerifyAndRotate') }}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
