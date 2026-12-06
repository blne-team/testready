<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { agentAccessLevels, type AgentAccess, type AgentConsentDecision, type AgentConsentRequest } from '@testready/shared'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import { accountApi } from './api'
import { agentAccessLabels } from './agentAccess'

const route = useRoute()
const session = useHostedSession()
const i18n = useI18nStore()
const request = computed(() => typeof route.query.request === 'string' ? route.query.request : '')
const consent = shallowRef<AgentConsentRequest>()
const access = ref<AgentAccess>('learning:read')
const redirecting = ref(false)
const { busy, message, failure, run } = useRequestTask()
/** A request the Worker rejects as invalid or denies cannot succeed on a retry. */
const canRetry = computed(() => !consent.value && failure.value?.code !== 'agent_request_invalid' && failure.value?.status !== 403)

/** Reads the session first, then asks the Worker what the agent requests of the signed-in account. */
function load() {
  return run(async signal => {
    consent.value = undefined
    const account = await session.read()
    if (!account || signal.aborted) return
    const current = await accountApi.consent(request.value, signal)
    if (signal.aborted) return
    access.value = current.requested
    consent.value = current
  }, 'agentConnectLoadError')
}

watch([request, () => session.account?.id], ([query]) => {
  if (query) void load()
}, { immediate: true })

function decide(decision: AgentConsentDecision['decision']) {
  const current = consent.value
  if (!current || redirecting.value) return
  void run(async signal => {
    const { redirectTo } = await accountApi.decideConsent({ handle: current.handle, decision, access: access.value }, signal)
    if (signal.aborted || consent.value !== current) return
    window.location.assign(redirectTo)
    redirecting.value = true
  }, 'agentConnectDecisionError')
}
</script>

<template>
  <section class="mx-auto w-full max-w-lg space-y-4">
    <PageHeader :title="i18n.t('agentConnectTitle')" />
    <template v-if="!request">
      <WorkspaceNotice tone="error" :text="i18n.t('agentConnectInvalid')" />
      <Button variant="outline" as-child><RouterLink :to="{ name: 'settings', hash: '#connected-agents' }">{{ i18n.t('settingsAgentsHeading') }}</RouterLink></Button>
    </template>
    <SignInPrompt v-else-if="session.account === null" prompt="agentConnectSignIn" />
    <template v-else>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button v-if="canRetry" variant="outline" size="sm" :disabled="busy" @click="load">
          {{ i18n.t('savedRetry') }}
        </Button>
      </WorkspaceNotice>
      <p v-if="!consent && !message" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />{{ i18n.t(session.account ? 'agentConnectLoading' : 'agentConnectChecking') }}
      </p>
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
          </dl>
          <WorkspaceNotice v-if="consent.client.loopback" :text="i18n.t('agentConnectLoopback')" />
          <fieldset class="grid gap-2" :disabled="busy || redirecting">
            <legend class="mb-2 text-sm font-medium">{{ i18n.t('agentAccess') }}</legend>
            <RadioGroup v-model="access" :aria-label="i18n.t('agentAccess')">
              <label v-for="level in agentAccessLevels" :key="level" class="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
                <RadioGroupItem class="mt-0.5" :value="level" />
                <span class="grid gap-1">
                  <span class="font-medium">{{ i18n.t(agentAccessLabels[level]) }}</span>
                  <span class="text-muted-foreground">{{ i18n.t(level === 'learning:read' ? 'agentAccessReadDetail' : 'agentAccessAuthorDetail') }}</span>
                </span>
              </label>
            </RadioGroup>
          </fieldset>
          <div class="flex flex-wrap justify-end gap-2">
            <Button variant="outline" :disabled="busy || redirecting" @click="decide('deny')">{{ i18n.t('agentConnectDeny') }}</Button>
            <Button :disabled="busy || redirecting" @click="decide('allow')"><Spinner v-if="busy || redirecting" />{{ i18n.t('agentConnectAllow') }}</Button>
          </div>
        </CardContent>
      </Card>
    </template>
  </section>
</template>
