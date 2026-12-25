<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { AgentConsentRequest, AgentRole } from '@testready/shared'
import { useRequestTask } from '@/app/requests/useRequestTask'
import PageFrame from '@/ui/page/PageFrame.vue'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import LoadingState from '@/ui/notices/LoadingState.vue'
import AgentAccess from './AgentAccess.vue'
import { accountApi, rolesInput } from '../api'

/**
 * What an agent asks of the person who opened its connection link: they see who asks, choose the one organization it may
 * work in and what it may do there, and allow or deny it. Either way the browser goes back to the agent.
 */
const route = useRoute()
const i18n = useI18nStore()
const request = computed(() => typeof route.query.request === 'string' ? route.query.request : '')
const consent = shallowRef<AgentConsentRequest>()
/** What it may do there: nothing is chosen for the person. */
const roles = shallowRef<AgentRole[] | null>()
const ready = computed(() => !!organization.value && (roles.value === null || !!roles.value?.length))
/** Where the agent is to work: chosen by the person, unless they are in one organization alone. */
const organization = ref<string>()
const redirecting = ref(false)
const { busy, message, failure, run } = useRequestTask()
/** A request the Worker rejects as invalid or denies cannot succeed on a retry. */
const canRetry = computed(() => !consent.value && failure.value?.code !== 'agent_request_invalid' && failure.value?.status !== 403)

/** Asks the Worker what the agent requests of the signed-in account. */
function load() {
  return run(async signal => {
    consent.value = undefined
    const current = await accountApi.consent(request.value, signal)
    if (signal.aborted) return
    organization.value = current.organizations.length === 1 ? current.organizations[0]!.id : undefined
    consent.value = current
  }, 'agentConnectLoadError')
}

watch(request, query => {
  if (query) void load()
}, { immediate: true })

// The roles are those of one organization.
watch(organization, () => { roles.value = undefined })

function decide(decision: 'allow' | 'deny') {
  const [current, place, chosen] = [consent.value, organization.value, roles.value]
  if (!current || redirecting.value || (decision === 'allow' && !ready.value)) return
  void run(async signal => {
    const { redirectTo } = await accountApi.decideConsent(decision === 'allow' ? { handle: current.handle, decision, organization: place!, roles: rolesInput(chosen!) } : { handle: current.handle, decision }, signal)
    if (signal.aborted || consent.value !== current) return
    window.location.assign(redirectTo)
    redirecting.value = true
  }, 'agentConnectDecisionError')
}
</script>

<template>
  <PageFrame width="narrow" :title="i18n.t('agentConnectTitle')">
    <template v-if="!request">
      <WorkspaceNotice tone="error" :text="i18n.t('agentConnectInvalid')" />
      <Button variant="outline" as-child><RouterLink :to="{ name: 'settings', hash: '#connected-agents' }">{{ i18n.t('settingsAgentsHeading') }}</RouterLink></Button>
    </template>
    <template v-else>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button v-if="canRetry" variant="outline" size="sm" :disabled="busy" @click="load">
          {{ i18n.t('commonRetry') }}
        </Button>
      </WorkspaceNotice>
      <LoadingState v-if="!consent && !message" :label="i18n.t('agentConnectLoading')" />
      <Card v-if="consent">
        <CardContent class="grid gap-5">
          <dl class="grid gap-3 text-sm">
            <div>
              <dt class="text-muted-foreground">{{ i18n.t('agentConnectName') }}</dt>
              <dd class="font-medium wrap-anywhere"><bdi>{{ consent.client.name }}</bdi></dd>
            </div>
            <div>
              <dt class="text-muted-foreground">{{ i18n.t('settingsAgentRedirectHost') }}</dt>
              <dd class="font-medium wrap-anywhere"><bdi>{{ consent.client.redirectHost }}</bdi></dd>
            </div>
            <div v-if="consent.organizations.length === 1">
              <dt class="text-muted-foreground">{{ i18n.t('permissionAreaOrganization') }}</dt>
              <dd class="font-medium wrap-anywhere"><bdi>{{ consent.organizations[0]!.name }}</bdi></dd>
            </div>
          </dl>
          <WorkspaceNotice v-if="consent.client.loopback" :text="i18n.t('agentConnectLoopback')" />
          <WorkspaceNotice v-if="!consent.organizations.length" :text="i18n.t('agentConnectNowhere')" />
          <fieldset v-if="consent.organizations.length > 1" class="grid gap-2" :disabled="busy || redirecting">
            <legend class="mb-2 text-sm font-medium">{{ i18n.t('agentConnectWhere') }}</legend>
            <RadioGroup v-model="organization" :aria-label="i18n.t('agentConnectWhere')">
              <label v-for="place in consent.organizations" :key="place.id" class="flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm">
                <RadioGroupItem :value="place.id" />
                <bdi class="min-w-0 font-medium wrap-anywhere">{{ place.name }}</bdi>
              </label>
            </RadioGroup>
          </fieldset>
          <fieldset v-if="organization" class="grid gap-2" :disabled="busy || redirecting">
            <legend class="mb-2 text-sm font-medium">{{ i18n.t('agentAccess') }}</legend>
            <AgentAccess :key="organization" v-model="roles" :organization="organization" :disabled="busy || redirecting" />
          </fieldset>
          <p v-if="consent.organizations.length" class="text-sm text-muted-foreground">{{ i18n.t('agentConnectShares') }}</p>
          <div class="flex flex-wrap justify-end gap-2">
            <Button variant="outline" :disabled="busy || redirecting" @click="decide('deny')">{{ i18n.t('agentConnectDeny') }}</Button>
            <Button :disabled="busy || redirecting || !ready" @click="decide('allow')"><Spinner v-if="busy || redirecting" />{{ i18n.t('agentConnectAllow') }}</Button>
          </div>
        </CardContent>
      </Card>
    </template>
  </PageFrame>
</template>
