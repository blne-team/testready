<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Plus } from '@lucide/vue'
import { canManage, newId, type HostedAccount, type LearnerGroup, type ManagedCollection } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi, type CollectionForm } from './api'
import { collectionFormValid } from './collectionAudience'
import CollectionSettingsForm from './CollectionSettingsForm.vue'

/** Creates a collection from its name and audience, then opens it. New collections are private to their audience by default. */
const props = defineProps<{ actor: HostedAccount; groups: readonly LearnerGroup[] }>()
const emit = defineEmits<{ created: [collection: ManagedCollection] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const open = ref(false)
const canEditAudience = computed(() => canManage(props.actor, 'content.audience.write'))
const form = ref<CollectionForm>(blank())
const showErrors = ref(false)

/** Staff who choose audiences start from a group audience; with no groups to choose, the collection reaches everyone signed in. */
function blank(): CollectionForm {
  return { id: newId(), title: '', audience: canEditAudience.value && props.groups.length ? 'groups' : 'signed_in', groupIds: [], revision: null }
}

function reset(value: boolean) {
  if (value) {
    form.value = blank()
    showErrors.value = false
    message.value = null
  }
}

function create() {
  const collection = form.value
  showErrors.value = true
  if (!collectionFormValid(collection)) return
  return run(async signal => {
    const { collection: created } = await managerApi.collection({
      ...collection, title: collection.title.trim(), groupIds: collection.audience === 'groups' ? collection.groupIds : [],
    }, signal)
    if (signal.aborted) return
    open.value = false
    toast.success(i18n.t('collectionCreated'))
    emit('created', created)
  }, 'commonSaveError')
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="reset">
    <DialogTrigger as-child>
      <Button type="button"><Plus aria-hidden="true" />{{ i18n.t('managerNewCollection') }}</Button>
    </DialogTrigger>
    <DialogContent class="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl" @escape-key-down="busy && $event.preventDefault()">
      <form class="grid gap-6" novalidate @submit.prevent="create">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('managerNewCollection') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('collectionCreateHint') }}</DialogDescription>
        </DialogHeader>
        <fieldset class="min-w-0" :disabled="busy">
          <CollectionSettingsForm v-model="form" :groups="groups" can-edit-title :can-edit-audience="canEditAudience" :show-errors="showErrors" />
        </fieldset>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <DialogClose as-child>
            <Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button>
          </DialogClose>
          <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('collectionCreate') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
