<script setup lang="ts">
import { ClipboardDocumentListIcon, CpuChipIcon, FlagIcon, RectangleStackIcon, ArrowsRightLeftIcon, UserGroupIcon, UsersIcon } from '@heroicons/vue/24/outline'
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { hasPermission } from '@exameow/shared'
import { hosted } from '@/api/hosted'
import { useManagerTask } from '@/composables/useManagerTask'
import { learningPages, managerSectionForRoute, managerSections } from '@/config/navigation'
import { useHostedSession } from '@/stores/hostedSession'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from './WorkspaceNotice.vue'

const route = useRoute()
const router = useRouter()
const i18n = useI18nStore()
const session = useHostedSession()
const account = computed(() => session.account)
const managerIcons = { collections: RectangleStackIcon, users: UsersIcon, groups: UserGroupIcon, audit: ClipboardDocumentListIcon, ai: CpuChipIcon, 'ai-groups': ArrowsRightLeftIcon, 'ai-reports': FlagIcon }
const visibleSections = computed(() => {
  const actor = account.value
  return actor ? managerSections.filter(section => section.visible(actor)) : []
})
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
    const { url } = await hosted.signIn(signal)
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
  <div class="staff-workspace" :class="{ 'staff-workspace--manager': inManager && visibleSections.length }">
    <template v-if="account && (canOpen || (inManager && visibleSections.length))">
      <aside v-if="inManager && visibleSections.length" class="workspace-rail">
        <nav class="workspace-nav" :class="{ 'workspace-nav--full': visibleSections.length > 4 }" :aria-label="i18n.t('managerTitle')">
          <ul>
            <li v-for="section in visibleSections" :key="section.id">
              <RouterLink v-slot="{ href, navigate }" :to="section.to" custom>
                <a class="workspace-nav-link" :aria-current="currentSection === section.id ? 'page' : undefined" :href="href" @click="navigate">
                  <component :is="managerIcons[section.id]" aria-hidden="true" />{{ i18n.t(section.label) }}
                </a>
              </RouterLink>
            </li>
          </ul>
        </nav>
      </aside>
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
