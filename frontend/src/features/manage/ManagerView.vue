<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { LearnerGroup, ManagedCollection, ManagerWorkspace } from '@testready/shared'
import { readWhole, usePagedList } from '@/app/paging'
import { managerApi } from './api'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import ManagerCollections from './ManagerCollections.vue'
import ManagerAccountDirectory from './ManagerAccountDirectory.vue'
import ManagerGroupDirectory from './ManagerGroupDirectory.vue'
import AuditHistory from './AuditHistory.vue'
import { byTitle, withSavedRow } from './savedRow'

const account = useSignedInAccount()
const route = useRoute()
const i18n = useI18nStore()
const task = useRequestTask()
const { busy, message } = task
const groups = usePagedList('groups', (cursor, signal) => managerApi.groups(cursor, null, signal), { task })
const collections = usePagedList('collections', (cursor, signal) => managerApi.collections(cursor, null, signal), { task })
const selectedGroup = ref<LearnerGroup>()
const selectedCollection = ref<ManagedCollection>()
const groupOptions = ref<LearnerGroup[]>()
const collectionOptions = ref<ManagedCollection[]>()
const ready = ref(false)
const addressReady = ref(false)
const groupId = computed(() => route.meta.section === 'groups' && typeof route.params.groupId === 'string' ? route.params.groupId : null)
const collectionId = computed(() => route.meta.section === 'collections' && typeof route.params.id === 'string' ? route.params.id : null)
const collectionChoices = computed(() => route.meta.section === 'users' || route.meta.section === 'audit')
const groupChoices = computed(() => collectionChoices.value || route.meta.section === 'collections')
const workspace = computed<ManagerWorkspace>(() => ({
  groups: groupOptions.value ?? groups.rows.value ?? [],
  groupsCursor: groups.cursor.value,
  collections: collectionOptions.value ?? collections.rows.value ?? [],
  collectionsCursor: collections.cursor.value,
}))
const listedGroups = computed(() => selectedGroup.value
  ? withSavedRow(groups.rows.value ?? [], selectedGroup.value, i18n.locale, row => row.name)
  : groups.rows.value ?? [])

async function readAddress(signal: AbortSignal, refresh = false) {
  const group = groupId.value
  const collection = collectionId.value
  const [groupDetail, collectionDetail, allGroups, allCollections] = await Promise.all([
    group ? managerApi.groups(null, group, signal) : null,
    collection ? managerApi.collections(null, collection, signal) : null,
    groupChoices.value && (!groupOptions.value || refresh)
      ? readWhole((cursor, abort) => managerApi.groups(cursor, null, abort), page => ({ rows: page.groups }), signal,
          { groups: groups.rows.value ?? [], nextCursor: groups.cursor.value }) : null,
    collectionChoices.value && (!collectionOptions.value || refresh)
      ? readWhole((cursor, abort) => managerApi.collections(cursor, null, abort), page => ({ rows: page.collections }), signal,
          { collections: collections.rows.value ?? [], nextCursor: collections.cursor.value }) : null,
  ])
  if (signal.aborted || group !== groupId.value || collection !== collectionId.value) return
  selectedGroup.value = groupDetail?.groups[0]
  selectedCollection.value = collectionDetail?.collections[0]
  if (allGroups) groupOptions.value = allGroups.rows
  if (allCollections) collectionOptions.value = allCollections.rows
  addressReady.value = true
}

async function refresh(signal: AbortSignal) {
  const result = await managerApi.workspace(signal)
  if (signal.aborted) return
  groups.show({ groups: result.groups, nextCursor: result.groupsCursor })
  collections.show({ collections: result.collections, nextCursor: result.collectionsCursor })
  groupOptions.value = undefined
  collectionOptions.value = undefined
  ready.value = true
  await readAddress(signal, true)
}

function load() {
  return task.run(signal => ready.value ? readAddress(signal) : refresh(signal), 'requestLoadFailed')
}

function updateCollection(collection: ManagedCollection) {
  collections.show({
    collections: withSavedRow(collections.rows.value ?? [], collection, i18n.locale, byTitle), nextCursor: collections.cursor.value,
  })
  if (collection.id === collectionId.value) selectedCollection.value = collection
  if (collectionOptions.value) collectionOptions.value = withSavedRow(collectionOptions.value, collection, i18n.locale, byTitle)
}

function updateGroup(group: LearnerGroup) {
  groups.show({ groups: withSavedRow(groups.rows.value ?? [], group, i18n.locale, row => row.name), nextCursor: groups.cursor.value })
  if (group.id === groupId.value) selectedGroup.value = group
  if (groupOptions.value) groupOptions.value = withSavedRow(groupOptions.value, group, i18n.locale, row => row.name)
}

watch([() => route.meta.section, groupId, collectionId], () => {
  task.cancel()
  addressReady.value = false
  void load()
}, { immediate: true })
</script>

<template>
  <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
    <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('commonRetry') }}</Button>
  </WorkspaceNotice>
  <LoadingState v-if="!addressReady && !message" />
  <template v-if="addressReady">
    <AuditHistory v-if="route.meta.section === 'audit'" :workspace="workspace" />
    <ManagerCollections v-else-if="route.meta.section === 'collections'" :actor="account"
      :workspace="{ ...workspace, collections: collections.rows.value ?? [] }" :selected="selectedCollection"
      :refresh="refresh" @change="updateCollection" />
    <ManagerAccountDirectory v-else-if="route.meta.section === 'users'" :actor="account" :groups="workspace.groups" :collections="workspace.collections" />
    <ManagerGroupDirectory v-else-if="route.meta.section === 'groups'" :actor="account" :groups="listedGroups" :refresh="refresh" @change="updateGroup" />
    <Button v-if="route.meta.section === 'collections' && !collectionId && collections.cursor.value" variant="outline"
      :disabled="busy" @click="collections.more">{{ i18n.t('savedMore') }}</Button>
    <Button v-if="route.meta.section === 'groups' && groups.cursor.value" variant="outline"
      :disabled="busy" @click="groups.more">{{ i18n.t('savedMore') }}</Button>
  </template>
</template>
