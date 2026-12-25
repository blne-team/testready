<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { AgentConnection, AgentRole } from '@testready/shared'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import AgentAccess from './AgentAccess.vue'
import { accountApi } from '../api'

/** Changes what a connected agent may do, at once for whatever it does next. */
const props = defineProps<{ agent: AgentConnection }>()
const emit = defineEmits<{ changed: [roles: AgentRole[] | null] }>()
const i18n = useI18nStore()
const open = ref(false)
const roles = shallowRef<AgentRole[] | null>()
const ready = computed(() => roles.value === null || !!roles.value?.length)
const { busy, message, run } = useRequestTask()
watch(open, shown => {
  if (!shown) return
  roles.value = props.agent.roles
  message.value = null
})

const save = () => run(async signal => {
  const chosen = roles.value ?? null
  await accountApi.setAgentRoles(props.agent, chosen, signal)
  if (signal.aborted) return
  open.value = false
  toast.success(i18n.t('agentAccessChanged'))
  emit('changed', chosen)
}, 'commonSaveError')
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child><Button variant="outline" size="sm" :aria-label="`${i18n.t('agentAccessChange')} · ${agent.clientName}`">{{ i18n.t('agentAccessChange') }}</Button></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle class="wrap-anywhere"><bdi>{{ agent.clientName }}</bdi></DialogTitle>
        <DialogDescription><bdi>{{ agent.organization.name }}</bdi></DialogDescription>
      </DialogHeader>
      <AgentAccess v-model="roles" :organization="agent.organization.id" :disabled="busy" />
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      <DialogFooter>
        <DialogClose as-child><Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button></DialogClose>
        <Button type="button" :disabled="!ready || busy" @click="save"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('learningSave') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
