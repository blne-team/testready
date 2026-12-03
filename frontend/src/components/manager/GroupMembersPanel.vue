<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import type { HostedAccount, LearnerGroup, ManagedGroupMember } from '@exameow/shared'
import { manager } from '@/api/manager'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{ group: LearnerGroup; actor: HostedAccount; canReadRoster: boolean; editable: boolean }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const memberInputId = useId()
const account = ref('')
const members = ref<ManagedGroupMember[]>([])
const cursor = ref<string | null>(null)
const loaded = ref(false)

async function load(signal: AbortSignal, append = false) {
  const page = await manager(signal).members(props.group.id, append ? cursor.value ?? undefined : undefined)
  if (signal.aborted || !props.canReadRoster) return
  members.value = append ? [...members.value, ...page.members] : page.members
  cursor.value = page.next
  loaded.value = true
}

function addMember() {
  const value = account.value.trim()
  if (!value || !props.editable) return
  return run(async signal => {
    await manager(signal).enroll(props.group.id, value)
    account.value = ''
    if (props.canReadRoster) await load(signal)
  }, 'managerSaved')
}

function removeMember(member: ManagedGroupMember) {
  return run(async signal => {
    await manager(signal).membership(props.group.id, member.id, false)
    members.value = members.value.filter(row => row.id !== member.id)
  }, 'managerSaved')
}

watch(() => props.canReadRoster, allowed => {
  if (allowed) void run(signal => load(signal))
  else {
    members.value = []
    cursor.value = null
    loaded.value = false
  }
}, { immediate: true })
</script>

<template>
  <section class="access-section">
    <h3>{{ i18n.t('managerGroupMembers') }}</h3>
    <p v-if="canReadRoster && busy && !loaded" class="workspace-hint access-spaced" role="status">{{ i18n.t('managerLoadingMembers') }}</p>
    <p v-else-if="canReadRoster && loaded && !members.length" class="workspace-hint access-spaced">{{ i18n.t('managerNoGroupMembers') }}</p>
    <ul v-if="canReadRoster && members.length" class="access-memberships">
      <li v-for="member in members" :key="member.id">
        <bdi>{{ member.email ?? member.id }}</bdi>
        <button v-if="editable && member.id !== actor.id && (member.role === 'learner' || (actor.role === 'owner' && member.role === 'manager'))" type="button" class="btn-text access-remove" :disabled="busy"
          :aria-label="i18n.t('managerRemoveMember', { member: member.email ?? member.id })" @click="removeMember(member)">
          {{ i18n.t('managerRemoveGroupMember') }}
        </button>
      </li>
    </ul>
    <button v-if="canReadRoster && cursor" type="button" class="btn-text access-spaced" :disabled="busy" @click="run(signal => load(signal, true))">
      {{ i18n.t('savedMore') }}
    </button>
    <form v-if="editable" class="access-inline-form access-spaced" @submit.prevent="addMember">
      <label :for="memberInputId" class="access-form-label">{{ i18n.t('managerMemberLookup') }}</label>
      <input :id="memberInputId" v-model="account" class="input-outlined" maxlength="254"
        :disabled="busy" />
      <button class="btn-outlined" type="submit" :disabled="busy || !account.trim()">{{ i18n.t('managerAddMembership') }}</button>
    </form>
    <WorkspaceNotice v-if="message" class="access-spaced" :tone="message === 'managerSaved' ? 'info' : 'error'"
      :text="i18n.t(message === 'savedLoadError' ? (canReadRoster && !loaded ? 'managerLoadMembersError' : 'managerUpdateError') : message)">
      <button v-if="canReadRoster && !loaded" class="btn-outlined" type="button" :disabled="busy" @click="run(signal => load(signal))">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
  </section>
</template>
