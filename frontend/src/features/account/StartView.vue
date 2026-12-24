<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronRight } from '@lucide/vue'
import { useOrganization } from '@/app/organization'
import { useSession } from '@/app/session'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'

/** The site's front door: signing in, then the organization the person belongs to, or which of them to open. */
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const { close } = useOrganization()
const { message, run } = useRequestTask()
const load = () => run(async () => { await session.read() }, 'workspaceSessionError')
onMounted(() => {
  close()
  void load()
})

const open = computed(() => session.memberships.filter(({ status }) => status === 'active'))
watch(() => session.account && open.value, organizations => {
  if (organizations && organizations.length === 1 && session.memberships.length === 1) void router.replace({ name: 'home', params: { organization: organizations[0]!.organization.slug } })
}, { immediate: true })
</script>

<template>
  <section class="mx-auto grid w-full max-w-xl gap-5">
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="session.account === undefined" :label="i18n.t('workspaceCheckingSession')" />
    <SignInPrompt v-else-if="session.account === null" prompt="startIntro" />
    <template v-else>
      <PageHeader :title="i18n.t('organizationsYours')" />
      <p v-if="!session.memberships.length" class="text-muted-foreground">{{ i18n.t('organizationsNone') }}</p>
      <ul v-else class="divide-y rounded-xl border">
        <li v-for="{ organization, status } in session.memberships" :key="organization.id">
          <RouterLink :to="{ name: 'home', params: { organization: organization.slug } }"
            class="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            <bdi class="min-w-0 flex-1 font-medium wrap-anywhere">{{ organization.name }}</bdi>
            <Badge v-if="status === 'suspended'" variant="outline">{{ i18n.t('organizationSuspendedBadge') }}</Badge>
            <ChevronRight class="size-5 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </template>
  </section>
</template>
