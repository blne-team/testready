<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { hasPermission } from '@testready/shared'
import { auth } from './http'
import { useManagerTask } from './useManagerTask'
import { learningPages, managerSectionForRoute, managerSections, visibleManagerGroups } from './navigation'
import { useHostedSession } from './session'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import DashboardLayout from './DashboardLayout.vue'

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

watch([() => route.fullPath, account], () => {
  if (route.name === 'manager' && !route.query.section && !canOpen.value && visibleSections.value.length) {
    void router.replace(visibleSections.value[0]!.to)
  }
}, { immediate: true })

const { busy, message, run } = useManagerTask(session.clear)
const { busy: signingIn, message: signInError, run: runSignIn } = useManagerTask(() => {
  signInError.value = 'savedSignInFailed'
})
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
    <div class="staff-workspace">
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'savedLoadError' ? 'workspaceSessionError' : message)">
      <button class="btn-outlined" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
    <RouterView v-if="canOpen" v-slot="{ Component }">
      <component :is="Component" :key="viewKey" :account="account" @denied="load(true)" />
    </RouterView>
    <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')" />
    </div>
  </DashboardLayout>
  <div v-else class="staff-workspace">
    <template v-if="account && canOpen">
      <div class="workspace-content">
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'savedLoadError' ? 'workspaceSessionError' : message)">
          <button class="btn-outlined" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</button>
        </WorkspaceNotice>
        <RouterView v-if="canOpen" v-slot="{ Component }">
          <component :is="Component" :key="viewKey" :account="account" @denied="load(true)" />
        </RouterView>
        <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')" />
      </div>
    </template>
    <div v-else class="workspace-entry">
      <h1>{{ i18n.t(inManager ? 'managerTitle' : learningPage?.to.name === 'generate' ? 'genTitle' : 'searchTitle') }}</h1>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'savedLoadError' ? 'workspaceSessionError' : message)">
        <button class="btn-outlined" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</button>
      </WorkspaceNotice>
      <template v-else-if="!busy && account === null">
        <WorkspaceNotice :text="i18n.t('workspaceSignInRequired')">
          <button class="btn-filled" :disabled="signingIn" type="button" @click="signIn">{{ i18n.t('savedSignIn') }}</button>
        </WorkspaceNotice>
        <WorkspaceNotice v-if="signInError" tone="error" :text="i18n.t('savedSignInFailed')" />
      </template>
      <WorkspaceNotice v-else-if="!busy && account" :text="i18n.t('workspacePageDenied')">
        <RouterLink class="btn-outlined" :to="hasPermission(account, 'practice.view') ? '/my-practice' : '/mine/records'">
          {{ i18n.t(hasPermission(account, 'practice.view') ? 'savedPracticeTitle' : 'mineRecords') }}
        </RouterLink>
      </WorkspaceNotice>
      <p v-else role="status">{{ i18n.t('workspaceCheckingSession') }}</p>
    </div>
  </div>
</template>

<style src="@/assets/workspace.css"></style>
