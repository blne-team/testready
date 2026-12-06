<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AreaLayout from '@/app/AreaLayout.vue'
import { useI18nStore } from '@/i18n/store'
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/ui/components/sidebar'
import { Pencil } from '@lucide/vue'
import LearningBreadcrumb from '../LearningBreadcrumb.vue'
import LearningLoadNotice from '../LearningLoadNotice.vue'
import { editorRoute } from '../routes'
import { useLearningResource } from '../useLearningResource'
import { provideAuthoringWorkspace, useAuthoringTrail } from './context'
import { authoring } from './api'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ learningId: string; staff: boolean }>()
const route = useRoute()
const i18n = useI18nStore()
const { data: workspace, failure, message, load } = useLearningResource(async signal => {
  const { workspace } = await authoring.workspace(props.learningId, signal)
  return workspace
})
provideAuthoringWorkspace(workspace)
const { home } = useAuthoringTrail(workspace)
const study = computed(() => route.meta.layout === 'study')
</script>

<template>
  <AreaLayout :label="i18n.t(staff ? 'navManage' : 'learningTitle')" :collapsed="study" :fill="study">
    <template #sidebar>
      <SidebarGroup v-if="workspace">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton as-child :tooltip="home.label">
              <RouterLink :to="home.to"><domain.learnings aria-hidden="true" /><span>{{ home.label }}</span></RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton as-child :tooltip="i18n.t('learningEdit')">
              <RouterLink :to="editorRoute(learningId, staff)"><Pencil aria-hidden="true" /><span>{{ i18n.t('learningEdit') }}</span></RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </template>
    <template v-if="!study" #toolbar>
      <LearningBreadcrumb :trail="[home]" :current="workspace?.learning.title ?? i18n.t('learningTitle')" :current-lang="i18n.contentLocale" />
    </template>
    <LearningLoadNotice v-if="!workspace || workspace.learning.owned === staff"
      :unavailable="failure?.status === 404 || !!workspace" :message="message" @retry="load" />
    <div v-else :class="study ? 'flex min-h-0 flex-1 flex-col' : 'mx-auto w-full max-w-6xl'">
      <RouterView :key="route.path" />
    </div>
  </AreaLayout>
</template>
