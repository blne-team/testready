<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useOrganization } from './organization'
import { usePageAccess, type PageAccessState } from './pageAccess'
import { useSession } from './session'
import SignInPrompt from './SignInPrompt.vue'

/**
 * Shows the current page once it is open to the person, and until then the session check, the ways to sign in, or why
 * they cannot use it with a way on: in one place for every page. Another person, another organization and another record
 * (`meta.viewKey`) each start a page over.
 */
const route = useRoute()
const i18n = useI18nStore()
const session = useSession()
const organization = useOrganization()
const { state, message, retry } = usePageAccess()
const viewKey = computed(() => [session.account?.id, route.meta.for === 'member' ? organization.current?.organization.id : '', route.meta.viewKey?.(route)].join(':'))
const refusals = { denied: 'pageDenied', 'not-a-member': 'organizationNotMember', suspended: 'organizationSuspended' } as const satisfies Partial<Record<PageAccessState, TextKey>>
const refusal = computed(() => state.value in refusals ? refusals[state.value as keyof typeof refusals] : null)
</script>

<template>
  <RouterView v-if="state === 'open'" v-slot="{ Component }">
    <component :is="Component" :key="viewKey" />
  </RouterView>
  <section v-else class="mx-auto grid w-full max-w-xl gap-4">
    <LoadingState v-if="state === 'checking'" :label="i18n.t('workspaceCheckingSession')" />
    <WorkspaceNotice v-else-if="state === 'failed'" tone="error" :text="i18n.t(message ?? 'workspaceSessionError')">
      <Button variant="outline" size="sm" type="button" @click="retry">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <SignInPrompt v-else-if="state === 'signed-out'" :prompt="route.meta.signInPrompt" />
    <WorkspaceNotice v-else-if="refusal" :text="i18n.t(refusal)">
      <Button variant="outline" size="sm" as-child>
        <RouterLink v-if="state === 'denied'" :to="{ name: 'home' }">{{ i18n.t('navHome') }}</RouterLink>
        <RouterLink v-else :to="{ name: 'start' }">{{ i18n.t('organizationsYours') }}</RouterLink>
      </Button>
    </WorkspaceNotice>
  </section>
</template>
