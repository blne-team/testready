<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/notices/LoadingState.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { useOrganization } from './organization'
import { usePageAccess, type PageAccessState } from './pageAccess'
import RetryNotice from '../requests/RetryNotice.vue'
import { useSession } from './session'
import SignInPrompt from '../sign-in/SignInPrompt.vue'

/**
 * Shows the current page once it is open to the person, and until then the session check, the ways to sign in, or why
 * they cannot use it with a way on: in one place for every page. Another person, another organization and another record
 * (`meta.viewKey`) each start a page over. A page for anyone goes on as it learns who is there: an invitation holds its
 * link in memory alone.
 */
const route = useRoute()
const i18n = useI18nStore()
const session = useSession()
const organization = useOrganization()
const { state, message, retry } = usePageAccess()
const viewKey = computed(() => [route.meta.for ? session.account?.id : '', route.meta.for === 'member' ? organization.current?.organization.id : '', route.meta.viewKey?.(route)].join(':'))
const refusals = { denied: 'pageDenied', 'not-a-member': 'organizationNotMember', suspended: 'organizationSuspended' } as const satisfies Partial<Record<PageAccessState, TextKey>>
const refusal = computed(() => state.value in refusals ? refusals[state.value as keyof typeof refusals] : null)
</script>

<template>
  <RouterView v-if="state === 'open'" v-slot="{ Component }">
    <component :is="Component" :key="viewKey" />
  </RouterView>
  <PageFrame v-else width="narrow">
    <LoadingState v-if="state === 'checking'" :label="i18n.t('workspaceCheckingSession')" />
    <RetryNotice v-else-if="state === 'failed'" :message="message ?? 'workspaceSessionError'" @retry="retry" />
    <SignInPrompt v-else-if="state === 'signed-out'" :prompt="route.meta.signInPrompt" />
    <WorkspaceNotice v-else-if="refusal" :text="i18n.t(refusal)">
      <Button variant="outline" size="sm" as-child>
        <RouterLink v-if="state === 'denied'" :to="{ name: 'home' }">{{ i18n.t('navHome') }}</RouterLink>
        <RouterLink v-else :to="{ name: 'start' }">{{ i18n.t('organizationsYours') }}</RouterLink>
      </Button>
    </WorkspaceNotice>
  </PageFrame>
</template>
