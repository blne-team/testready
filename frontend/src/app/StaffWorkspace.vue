<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { createReusableTemplate } from '@vueuse/core'
import { canReadHostedAiConfig, hasPermission } from '@testready/shared'
import { useRequestTask } from './useRequestTask'
import { aiSettingsRoute, canOpenLearningPage, learningPages, managerSectionForRoute, visibleManagerGroups } from './navigation'
import { useHostedSession } from './session'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Skeleton } from '@/ui/components/skeleton'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import {
  SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
} from '@/ui/components/sidebar'
import SignInPrompt from './SignInPrompt.vue'
import AreaLayout from './AreaLayout.vue'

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
const inManager = computed(() => route.path.split('/')[1] === 'manager')
const currentSection = computed(() => account.value ? managerSectionForRoute(route, account.value) : undefined)
const viewKey = computed(() => {
  return inManager.value ? `${session.grantsKey}:${route.params.learningId ?? ''}` : account.value?.id
})
const learningPage = computed(() => learningPages.find(entry => route.path === '/' + entry.to.name || route.path.startsWith('/' + entry.to.name + '/')))
const canOpen = computed(() => {
  const actor = account.value
  if (!actor) return false
  if (inManager.value) return visibleSections.value.some(section => section.id === currentSection.value)
  const page = learningPage.value
  return page ? canOpenLearningPage(actor, page) : false
})
const location = computed(() => {
  for (const group of visibleGroups.value) {
    const section = group.sections.find(entry => entry.id === currentSection.value)
    if (section) return { group, section }
  }
  return undefined
})
/** A page that needs an AI model: an account with the grant but no model learns why, and staff who set up AI get a link. */
const needsModel = computed(() => !!account.value && !!learningPage.value?.requiresModel &&
  hasPermission(account.value, learningPage.value.permission) && !account.value.tutorModel)
const pageTitle = computed(() => i18n.t(inManager.value || !learningPage.value ? 'managerTitle' : learningPage.value.title))

watch([() => route.fullPath, account], () => {
  if (route.name === 'manager' && !route.query.section && !canOpen.value && visibleSections.value.length) {
    void router.replace(visibleSections.value[0]!.to)
  }
}, { immediate: true })

const { busy, message, run } = useRequestTask()
const sessionError = computed(() => message.value && i18n.t(message.value))
/** The session check's failure with its retry, which each of the frames below shows. */
const [DefineSessionError, SessionError] = createReusableTemplate()

function load(refresh = false) {
  return run(async () => {
    await (refresh ? session.refresh() : session.read())
  }, 'workspaceSessionError')
}
onMounted(() => {
  if (session.account === undefined) void load()
})
</script>

<template>
  <DefineSessionError>
    <WorkspaceNotice tone="error" :text="sessionError!">
      <Button variant="outline" size="sm" :disabled="busy" type="button" @click="load(true)">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
  </DefineSessionError>
  <AreaLayout v-if="account && inManager && visibleSections.length && !route.meta.authoring" :label="i18n.t('managerTitle')">
    <template #sidebar>
      <SidebarGroup v-for="group in visibleGroups" :key="group.id">
        <SidebarGroupLabel>{{ i18n.t(group.label) }}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-for="section in group.sections" :key="section.id">
              <SidebarMenuButton as-child :is-active="section.id === currentSection" :tooltip="i18n.t(section.label)">
                <RouterLink :to="section.to" :aria-current="section.id === currentSection ? 'page' : undefined">
                  <component :is="section.icon" aria-hidden="true" />
                  <span>{{ i18n.t(section.label) }}</span>
                </RouterLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </template>
    <template #toolbar>
      <Breadcrumb v-if="location">
        <BreadcrumbList>
          <BreadcrumbItem>{{ i18n.t(location.group.label) }}</BreadcrumbItem>
          <BreadcrumbSeparator class="rtl:rotate-180" />
          <BreadcrumbItem><BreadcrumbPage>{{ i18n.t(location.section.label) }}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </template>

    <SessionError v-if="sessionError" />
    <RouterView v-if="canOpen" v-slot="{ Component }">
      <component :is="Component" :key="viewKey" />
    </RouterView>
    <WorkspaceNotice v-else :text="i18n.t('workspacePageDenied')" />
  </AreaLayout>
  <div v-else-if="account && canOpen" :class="route.meta.authoring ? 'flex min-h-0 flex-1 flex-col' : 'grid min-w-0 gap-6'">
    <SessionError v-if="sessionError" />
    <RouterView v-slot="{ Component }">
      <component :is="Component" :key="viewKey" />
    </RouterView>
  </div>
  <section v-else class="mx-auto grid w-full max-w-xl gap-4">
    <PageHeader :title="pageTitle" />
    <SessionError v-if="sessionError" />
    <SignInPrompt v-else-if="!busy && account === null" />
    <WorkspaceNotice v-else-if="!busy && needsModel" :text="i18n.t('generateNeedsModel')">
      <Button v-if="canReadHostedAiConfig(account!)" variant="outline" size="sm" as-child>
        <RouterLink :to="aiSettingsRoute">{{ i18n.t('managerAiModels') }}</RouterLink>
      </Button>
    </WorkspaceNotice>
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

