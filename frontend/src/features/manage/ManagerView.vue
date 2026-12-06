<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { LearnerGroup, ManagedCollection, ManagerWorkspace } from '@testready/shared'
import { manager } from './api'
import { currentManagerSection } from '@/app/navigation'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Skeleton } from '@/ui/components/skeleton'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import ManagerCollections from './ManagerCollections.vue'
import ManagerAccountDirectory from './ManagerAccountDirectory.vue'
import ManagerGroupDirectory from './ManagerGroupDirectory.vue'
import AuditHistory from './AuditHistory.vue'

/**
 * The query-addressed manager sections. Every section shares one workspace snapshot (visible groups and collections),
 * loaded once and refreshed after changes that affect it; audit history loads its own events and names them from it.
 */
const account = useSignedInAccount()
const route = useRoute()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const workspace = ref<ManagerWorkspace>()
const section = computed(() => route.meta.managerSection ?? currentManagerSection(route.query.section, account.value))

async function refresh(signal: AbortSignal) {
  const result = await manager(signal).workspace()
  if (!signal.aborted) workspace.value = result
}

function load() {
  return run(refresh, 'requestLoadFailed')
}

function updateCollection(collection: ManagedCollection) {
  if (!workspace.value) return
  const collections = workspace.value.collections.filter(existing => existing.id !== collection.id)
  workspace.value.collections = [...collections, collection].sort((a, b) => a.title.localeCompare(b.title, i18n.locale))
}

function updateGroup(group: LearnerGroup) {
  if (!workspace.value) return
  const groups = workspace.value.groups.filter(existing => existing.id !== group.id)
  workspace.value.groups = [...groups, group].sort((a, b) => a.name.localeCompare(b.name, i18n.locale))
}

watch(section, () => {
  if (!workspace.value) void load()
}, { immediate: true })
</script>

<template>
  <WorkspaceNotice v-if="!workspace && message" tone="error" :text="i18n.t(message)">
    <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
  </WorkspaceNotice>
  <div v-else-if="!workspace" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton class="h-8 w-48" />
    <Skeleton class="h-4 w-80 max-w-full" />
    <Skeleton class="h-64 w-full" />
  </div>
  <AuditHistory v-else-if="section === 'audit'" :workspace="workspace" />
  <ManagerCollections v-else-if="section === 'collections'" :actor="account" :workspace="workspace" :refresh="refresh" @change="updateCollection" />
  <ManagerAccountDirectory v-else-if="section === 'users'" :actor="account" :groups="workspace.groups" :collections="workspace.collections" />
  <ManagerGroupDirectory v-else-if="section === 'groups'" :actor="account" :groups="workspace.groups" :refresh="refresh" @change="updateGroup" />
</template>
