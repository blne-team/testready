<script setup lang="ts">
import type { AgentConnection } from '@testready/shared'
import { toast } from 'vue-sonner'
import { apiUrl } from '@/app/requests/http'
import { useRequestTask } from '@/app/requests/useRequestTask'
import AgentRoleWords from '@/app/access/AgentRoleWords.vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import CopyButton from '@/ui/controls/CopyButton.vue'
import PageSection from '@/ui/page/PageSection.vue'
import AgentAccessDialog from './AgentAccessDialog.vue'
import { accountApi } from '../api'

/**
 * The MCP server's address to give an agent, and the agents the person connected, each with the
 * organization it works in, what it may do there, and Disconnect. A disconnect
 * that fails says so in its dialog, until the dialog opens or closes again.
 */
const agents = defineModel<AgentConnection[]>('agents', { required: true })
const i18n = useI18nStore()
const address = `${location.origin}${apiUrl('/mcp')}`
const { busy, message, run } = useRequestTask()

function disconnect(agent: AgentConnection, done: () => void) {
  return run(async signal => {
    await accountApi.disconnectAgent(agent, signal)
    if (signal.aborted) return
    done()
    agents.value = agents.value.filter(connection => connection.id !== agent.id)
    toast.success(i18n.t('settingsAgentDisconnected'))
  }, 'settingsAgentDisconnectError')
}
</script>

<template>
  <PageSection id="connected-agents" class="scroll-mt-[calc(var(--site-header-height)+1rem)]" :title="i18n.t('settingsAgentsHeading')">
    <Card class="gap-0 py-0">
      <CardContent class="grid gap-2 py-5">
        <h3 class="text-sm font-medium">{{ i18n.t('settingsAgentAddress') }}</h3>
        <div class="flex flex-wrap items-center gap-2">
          <code dir="ltr" class="min-w-0 flex-1 basis-48 select-all rounded-md bg-muted px-3 py-2 text-xs wrap-anywhere sm:text-sm">{{ address }}</code>
          <CopyButton size="sm" :text="address" :label="i18n.t('settingsAgentAddressCopy')" />
        </div>
      </CardContent>
      <CardContent v-if="agents.length === 0" class="border-t py-5 text-sm text-muted-foreground">
        {{ i18n.t('settingsAgentsEmpty') }}
      </CardContent>
      <ul v-if="agents.length">
        <li v-for="agent in agents" :key="agent.id" class="border-t">
          <CardContent class="flex flex-wrap items-start justify-between gap-3 py-5">
            <div class="min-w-0 flex-1 basis-56 space-y-2">
              <h3 class="font-medium wrap-anywhere" dir="auto">{{ agent.clientName }}</h3>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt class="text-muted-foreground">{{ i18n.t('permissionAreaOrganization') }}</dt>
                <dd class="wrap-anywhere"><bdi>{{ agent.organization.name }}</bdi></dd>
                <dt class="text-muted-foreground">{{ i18n.t('settingsAgentRedirectHost') }}</dt>
                <dd class="wrap-anywhere"><bdi>{{ agent.redirectHost }}</bdi></dd>
                <dt class="text-muted-foreground">{{ i18n.t('settingsAgentConnectedAt') }}</dt>
                <dd><time :datetime="new Date(agent.createdAt).toISOString()">{{ i18n.d(agent.createdAt, 'dateTime') }}</time></dd>
                <dt class="text-muted-foreground">{{ i18n.t('agentAccess') }}</dt>
                <dd v-if="!agent.roles">{{ i18n.t('agentAccessAll') }}</dd>
                <dd v-else-if="!agent.roles.length">{{ i18n.t('agentAccessEnded') }}</dd>
                <dd v-else class="grid gap-1"><AgentRoleWords v-for="role in agent.roles" :key="`${role.scope.id} ${role.roleId}`" :role="role" /></dd>
              </dl>
            </div>
            <div class="flex flex-wrap gap-2">
            <AgentAccessDialog :agent="agent" @changed="roles => { agents = agents.map(entry => entry.id === agent.id ? { ...entry, roles } : entry) }" />
            <ConfirmAction :title="i18n.t('settingsAgentDisconnectTitle', { name: agent.clientName })"
              :description="i18n.t('settingsAgentDisconnectDescription')" :confirm-label="i18n.t('settingsAgentDisconnect')"
              :busy="busy" :error="message && i18n.t(message)" destructive @confirm="done => disconnect(agent, done)" @update:open="message = null">
              <Button variant="outline" size="sm" :disabled="busy" :aria-label="`${i18n.t('settingsAgentDisconnect')} · ${agent.clientName}`">
                {{ i18n.t('settingsAgentDisconnect') }}
              </Button>
            </ConfirmAction>
            </div>
          </CardContent>
        </li>
      </ul>
    </Card>
  </PageSection>
</template>
