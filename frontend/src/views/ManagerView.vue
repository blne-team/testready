<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { AuditEvent, HostedAccount, LearnerGroup, ManagerWorkspace } from '@exameow/shared'
import { manager } from '@/api/manager'
import { currentManagerSection } from '@/config/navigation'
import ManagerCollections from '@/components/manager/ManagerCollections.vue'
import ManagerAccounts from '@/components/manager/ManagerAccounts.vue'
import WorkspaceHeading from '@/components/workspace/WorkspaceHeading.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ account: HostedAccount }>()
const emit = defineEmits<{ denied: [] }>()
const route = useRoute()
const i18n = useI18nStore()
const workspaceTask = useManagerTask(() => emit('denied'))
const auditTask = useManagerTask(() => emit('denied'))
const workspace = ref<ManagerWorkspace | null>(null)
const events = ref<AuditEvent[] | null>(null)
const sections = {
  collections: { title: 'managerCollections', intro: 'workspaceCollectionsIntro' },
  users: { title: 'managerUsers', intro: 'workspaceAccountsIntro' },
  groups: { title: 'managerGroups', intro: 'workspaceAccountsIntro' },
  audit: { title: 'managerAudit', intro: 'workspaceAuditIntro' },
} as const
const section = computed(() => currentManagerSection(route.query.section, props.account))
const activeTask = computed(() => section.value === 'audit' ? auditTask : workspaceTask)
const busy = computed(() => activeTask.value.busy.value)
const message = computed(() => activeTask.value.message.value)
const initialCollection = computed(() => typeof route.query.collection === 'string' ? route.query.collection : undefined)
const initialResource = computed(() => typeof route.query.resource === 'string' ? route.query.resource : undefined)

async function refresh(signal: AbortSignal) {
  const result = await manager(signal).workspace()
  if (!signal.aborted) workspace.value = result
}

function updateGroup(group: LearnerGroup) {
  if (!workspace.value) return
  const groups = workspace.value.groups.filter(existing => existing.id !== group.id)
  workspace.value.groups = [...groups, group].sort((a, b) => a.name.localeCompare(b.name, i18n.locale))
}

function load() {
  if (section.value !== 'audit') return workspaceTask.run(refresh)
  return auditTask.run(async signal => {
    const result = await manager(signal).audit()
    if (!signal.aborted) events.value = result.events
  })
}

watch(section, value => {
  if (value === 'audit' || !workspace.value) void load()
}, { immediate: true })
</script>

<template>
  <section>
    <WorkspaceHeading :title="i18n.t(sections[section].title)" :description="i18n.t(sections[section].intro)" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <button class="btn-outlined" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
    <p v-else-if="busy" class="workspace-hint" role="status">{{ i18n.t('savedLoading') }}</p>
    <template v-else-if="section !== 'audit' && workspace">
      <ManagerCollections v-if="section === 'collections'" :actor="account" :workspace="workspace" :refresh="refresh" :initial-collection="initialCollection" :initial-resource="initialResource" @denied="emit('denied')" />
      <ManagerAccounts v-else-if="section === 'users' || section === 'groups'" :section="section" :account="props.account" :groups="workspace.groups" :collections="workspace.collections" :refresh="refresh"
        @group-change="updateGroup" @denied="emit('denied')" />
    </template>
    <section v-else-if="section === 'audit' && events">
      <WorkspaceNotice v-if="events.length === 0" :text="i18n.t('managerNoEvents')" />
      <ul v-else class="workspace-result-list">
        <li v-for="event in events" :key="event.id" class="grid gap-2 break-words text-sm sm:grid-cols-[1fr_1fr_auto]">
          <div><strong>{{ event.action.replace('.', ' ').replaceAll('_', ' ') }}</strong><p v-if="event.detail" class="workspace-hint">{{ event.detail }}</p></div>
          <div>{{ event.actorEmail ?? event.actorId }}<p class="workspace-meta">{{ event.targetId }}</p></div>
          <time class="workspace-meta tabular-nums" :datetime="new Date(event.createdAt).toISOString()">{{ new Date(event.createdAt).toLocaleString(i18n.locale) }}</time>
        </li>
      </ul>
    </section>
  </section>
</template>
