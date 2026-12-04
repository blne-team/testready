<script setup lang="ts">
import { computed } from 'vue'
import { canBrowseGroups, hasGroupPermission, hasPermission, type HostedAccount, type LearnerGroup, type ManagedCollection } from '@testready/shared'
import ManagerAccountDirectory from './ManagerAccountDirectory.vue'
import ManagerGroupDirectory from './ManagerGroupDirectory.vue'

const props = defineProps<{ section: 'users' | 'groups'; account: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[]; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: []; 'group-change': [group: LearnerGroup] }>()
const canReadUsers = computed(() => hasPermission(props.account, 'accounts.read'))
const canReadGroups = computed(() => canBrowseGroups(props.account))
const visibleGroups = computed(() => props.groups.filter(group => hasGroupPermission(props.account, group.id, 'groups.read')))
</script>

<template>
  <div class="access-workspace">
    <ManagerAccountDirectory v-if="section === 'users' && canReadUsers" :actor="account" :groups="groups" :collections="collections" @denied="emit('denied')" />
    <ManagerGroupDirectory v-if="section === 'groups' && canReadGroups" :groups="visibleGroups"
      :actor="account" :refresh="refresh" @change="emit('group-change', $event)" @denied="emit('denied')" />
  </div>
</template>

<style src="./access.css"></style>
