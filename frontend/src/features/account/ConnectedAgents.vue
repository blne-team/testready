<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { Copy } from '@lucide/vue'
import type { AgentConnection } from '@testready/shared'
import { toast } from 'vue-sonner'
import { apiUrl } from '@/app/http'
import { useRequestTask } from '@/app/useRequestTask'
import { agentAccessLabels } from './agentAccess'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { Spinner } from '@/ui/components/spinner'
import { accountApi } from './api'

const i18n = useI18nStore()
const id = useId()
const address = `${location.origin}${apiUrl('/mcp')}`
const agents = shallowRef<AgentConnection[]>()
const dateFormat = computed(() => new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }))
const { busy, message, run } = useRequestTask()

function load() {
  return run(async signal => {
    const response = await accountApi.agents(signal)
    if (!signal.aborted) agents.value = response.agents
  }, undefined, 'settingsAgentsLoadError')
}

function disconnect(agent: AgentConnection, done: () => void) {
  return run(async signal => {
    await accountApi.disconnectAgent(agent.id, signal)
    if (signal.aborted) return
    done()
    agents.value = agents.value?.filter(connection => connection.id !== agent.id)
    toast.success(i18n.t('settingsAgentDisconnected'))
  }, undefined, 'settingsAgentDisconnectError')
}

async function copyAddress() {
  try {
    await navigator.clipboard.writeText(address)
    toast.success(i18n.t('settingsAgentAddressCopied'))
  } catch {
    toast.error(i18n.t('settingsAgentAddressCopyError'))
  }
}

void load()
</script>

<template>
  <section id="connected-agents" class="scroll-mt-[calc(var(--site-header-height)+1rem)] space-y-3" :aria-labelledby="id">
    <h2 :id="id" class="text-lg font-semibold">{{ i18n.t('settingsAgentsHeading') }}</h2>
    <Card class="gap-0 py-0">
      <CardContent class="grid gap-2 py-5">
        <h3 class="text-sm font-medium">{{ i18n.t('settingsAgentAddress') }}</h3>
        <div class="flex flex-wrap items-center gap-2">
          <code dir="ltr" class="min-w-0 flex-1 basis-48 select-all rounded-md bg-muted px-3 py-2 text-xs wrap-anywhere sm:text-sm">{{ address }}</code>
          <Button variant="outline" size="sm" @click="copyAddress">
            <Copy aria-hidden="true" />{{ i18n.t('settingsAgentAddressCopy') }}
          </Button>
        </div>
      </CardContent>
      <CardContent v-if="busy && !agents" class="border-t py-5">
        <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />{{ i18n.t('settingsAgentsLoading') }}</p>
      </CardContent>
      <CardContent v-if="message" class="border-t py-5">
        <WorkspaceNotice tone="error" :text="i18n.t(message)">
          <Button v-if="!agents" variant="outline" size="sm" @click="load">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
      </CardContent>
      <CardContent v-if="agents?.length === 0" class="border-t py-5 text-sm text-muted-foreground">
        {{ i18n.t('settingsAgentsEmpty') }}
      </CardContent>
      <ul v-if="agents?.length">
        <li v-for="agent in agents" :key="agent.id" class="border-t">
          <CardContent class="flex flex-wrap items-start justify-between gap-3 py-5">
            <div class="min-w-0 flex-1 basis-56 space-y-2">
              <h3 class="font-medium wrap-anywhere" dir="auto">{{ agent.clientName }}</h3>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt class="text-muted-foreground">{{ i18n.t('settingsAgentRedirectHost') }}</dt>
                <dd class="wrap-anywhere"><bdi>{{ agent.redirectHost }}</bdi></dd>
                <dt class="text-muted-foreground">{{ i18n.t('settingsAgentConnectedAt') }}</dt>
                <dd><time :datetime="new Date(agent.createdAt).toISOString()">{{ dateFormat.format(agent.createdAt) }}</time></dd>
                <dt class="text-muted-foreground">{{ i18n.t('agentAccess') }}</dt>
                <dd>{{ i18n.t(agentAccessLabels[agent.access]) }}</dd>
              </dl>
            </div>
            <ConfirmAction :title="i18n.t('settingsAgentDisconnectTitle', { name: agent.clientName })"
              :description="i18n.t('settingsAgentDisconnectDescription')" :confirm-label="i18n.t('settingsAgentDisconnect')"
              :busy="busy" :error="message && i18n.t(message)" destructive @confirm="done => disconnect(agent, done)">
              <Button variant="outline" size="sm" :disabled="busy" :aria-label="i18n.t('settingsAgentDisconnectTitle', { name: agent.clientName })">
                {{ i18n.t('settingsAgentDisconnect') }}
              </Button>
            </ConfirmAction>
          </CardContent>
        </li>
      </ul>
    </Card>
  </section>
</template>
