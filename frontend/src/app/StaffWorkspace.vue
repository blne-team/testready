<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { hasPermission } from '@testready/shared'
import { auth } from './http'
import { useRequestTask } from './useRequestTask'
import { learningPages, managerSectionForRoute, managerSections, visibleManagerGroups } from './navigation'
import { useHostedSession } from './session'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Skeleton } from '@/ui/components/skeleton'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import DashboardLayout from './DashboardLayout.vue'

/**
 * Frames the staff workspace and the permission-gated learner tools (Generate, Search). It resolves the session, keeps
 * each page keyed to the signed-in account and its grants, and shows sign-in or access notices instead of a page the
 * account cannot use.
 */
const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const session = useHostedSession()
const account = computed(() => session.account)
const visibleGroups = computed(() => account.value ? visibleManagerGroups(account.value) : [])
const visibleSections = computed(() => visibleGroups.value.flatMap(group => group.sections))
const inManager = computed(() => managerSections.some(section => section.to.name === route.name))
const currentSection = computed(() => account.value ? managerSectionForRoute(route, account.value) : undefined)
const viewKey = computed(() => {
  const actor = account.value
  if (!actor) return ''
  return inManager.value
    ? JSON.stringify([route.name, actor.id, actor.role, actor.permissions, actor.groupDelegations, actor.collectionDelegations])
    : `${actor.id}:${route.name?.toString()}`
})
const learningPage = computed(() => learningPages.find(entry => route.path === '/' + entry.to.name || route.path.startsWith('/' + entry.to.name + '/')))
const canOpen = computed(() => {
  const actor = account.value
  if (!actor) return false
  if (inManager.value) return visibleSections.value.some(section => section.id === currentSection.value)
  const page = learningPage.value
  return page ? hasPermission(actor, page.permission) : false
})
const pageTitle = computed(() => i18n.t(inManager.value ? 'managerTitle' : learningPage.value?.to.name === 'generate' ? 'genTitle' : 'searchTitle'))

watch([() => route.fullPath, account], () => {
  if (route.name === 'manager' && !route.query.section && !canOpen.value && visibleSections.value.length) {
    void router.replace(visibleSections.value[0]!.to)
  }
}, { immediate: true })

const { busy, message, run } = useRequestTask(session.clear)
const { busy: signingIn, message: signInError, run: runSignIn } = useRequestTask(() => {
  signInError.value = 'savedSignInFailed'
})
const sessionError = computed(() => message.value && i18n.t(message.value === 'savedLoadError' ? 'workspaceSessionError' : message.value))

function load(refresh = false) {
  return run(async () => {
    await (refresh ? session.refresh() : session.read())
  })
}

function signIn() {
  return runSignIn(async signal => {
    const { url } = await auth.signIn(signal)
    if (signal.aborted) return
    session.rememberSignInPath(route.fullPath)
    window.location.assign(url)
  })
}
onMounted(() => {
  if (session.account === undefined) void load()
})
</script>

<template>
  <DashboardLayout v-if="account && inManager && visibleSections.length" title="managerTitle" :groups="visibleGroups" :current="currentSection">
    <WorkspaceNotice v-if="sessionError" tone="error" :text="sessionError">
      <Button variant="outline" size="sm" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <RouterView v-if="canOpen" v-slot="{ Component }">
      <component :is="Component" :key="viewKey" :account="account" @denied="load(true)" />
    </RouterView>
    <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')" />
  </DashboardLayout>
  <div v-else-if="account && canOpen" class="grid min-w-0 gap-6">
    <WorkspaceNotice v-if="sessionError" tone="error" :text="sessionError">
      <Button variant="outline" size="sm" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <RouterView v-slot="{ Component }">
      <component :is="Component" :key="viewKey" :account="account" @denied="load(true)" />
    </RouterView>
  </div>
  <section v-else class="mx-auto grid w-full max-w-xl gap-4">
    <h1 class="text-2xl font-semibold tracking-tight">{{ pageTitle }}</h1>
    <WorkspaceNotice v-if="sessionError" tone="error" :text="sessionError">
      <Button variant="outline" size="sm" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <template v-else-if="!busy && account === null">
      <WorkspaceNotice :text="i18n.t('workspaceSignInRequired')">
        <Button size="sm" :disabled="signingIn" type="button" @click="signIn">{{ i18n.t('savedSignIn') }}</Button>
      </WorkspaceNotice>
      <WorkspaceNotice v-if="signInError" tone="error" :text="i18n.t('savedSignInFailed')" />
    </template>
    <WorkspaceNotice v-else-if="!busy && account" :text="i18n.t('workspacePageDenied')">
      <Button variant="outline" size="sm" as-child>
        <RouterLink :to="hasPermission(account, 'practice.view') ? '/my-practice' : '/mine/records'">
          {{ i18n.t(hasPermission(account, 'practice.view') ? 'savedPracticeTitle' : 'mineRecords') }}
        </RouterLink>
      </Button>
    </WorkspaceNotice>
    <div v-else class="grid gap-3" role="status" :aria-label="i18n.t('workspaceCheckingSession')">
      <Skeleton class="h-5 w-2/3" />
      <Skeleton class="h-20 w-full" />
    </div>
  </section>
</template>

