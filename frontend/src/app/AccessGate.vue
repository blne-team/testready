<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerSection } from './navigation'
import { usePageAccess } from './pageAccess'
import { useHostedSession } from './session'
import SignInPrompt from './SignInPrompt.vue'
import { useSiteNavigation } from './useSiteNavigation'

/**
 * Shows the current page once its route admits the signed-in account (`meta.access`), keyed to the account and its
 * grants so a change of either starts the page over; a route may add its own key (`meta.viewKey`) for a page that
 * starts over for each record it opens. Until then it shows, in one place for every page, the session check, the
 * sign-in options, or why the account cannot use the page with a way on.
 */
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const session = useHostedSession()
const access = usePageAccess()
const { learner } = useSiteNavigation()
const viewKey = computed(() => `${session.grantsKey ?? ''}:${route.meta.viewKey?.(route) ?? ''}`)
/** Where a denied account can go instead: the first learner destination other than this page. */
const elsewhere = computed(() => learner.value.find(destination => router.resolve(destination.to).path !== route.path))
/** The section where staff choose models, offered to an account that may open it. */
const models = managerSection('ai')
</script>

<template>
  <RouterView v-if="access.state.value === 'open'" v-slot="{ Component }">
    <component :is="Component" :key="viewKey" />
  </RouterView>
  <section v-else class="mx-auto grid w-full max-w-xl gap-4">
    <LoadingState v-if="access.state.value === 'checking'" :label="i18n.t('workspaceCheckingSession')" />
    <WorkspaceNotice v-else-if="access.state.value === 'failed'" tone="error" :text="i18n.t(access.message.value ?? 'workspaceSessionError')">
      <Button variant="outline" size="sm" type="button" :disabled="access.busy.value" @click="access.retry">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <SignInPrompt v-else-if="access.state.value === 'signed-out'" :prompt="route.meta.signInPrompt" />
    <WorkspaceNotice v-else-if="access.state.value === 'needs-model'" :text="i18n.t('generateNeedsModel')">
      <Button v-if="session.account && models.access(session.account)" variant="outline" size="sm" as-child>
        <RouterLink :to="{ name: models.route }">{{ i18n.t(models.label) }}</RouterLink>
      </Button>
    </WorkspaceNotice>
    <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')">
      <Button v-if="elsewhere" variant="outline" size="sm" as-child>
        <RouterLink :to="elsewhere.to">{{ i18n.t(elsewhere.label) }}</RouterLink>
      </Button>
    </WorkspaceNotice>
  </section>
</template>
