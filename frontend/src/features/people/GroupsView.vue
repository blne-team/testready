<script setup lang="ts">
import { onMounted, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Plus } from '@lucide/vue'
import { peopleLimits } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useRequestTask } from '@/app/useRequestTask'
import PageFrame from '@/ui/PageFrame.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useAssistant } from '@/assistant/useAssistant'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListDetail from '@/ui/ListDetail.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { peopleApi } from './api'
import GroupPanel from './GroupPanel.vue'

/** The groups there are, and the one chosen beside them. */
defineProps<{ groupId?: string }>()
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const assistant = useAssistant()
const id = useId()
const groups = usePagedList('items', peopleApi.groups)
onMounted(groups.load)
// One the assistant made on the person's word is listed as soon as it is there.
watch(() => assistant.lastChange, change => { if (change?.act.startsWith('group_') && change.state === 'done') void groups.load() })

const { busy, message, run } = useRequestTask()
const making = ref(false)
const name = ref('')
const create = () => run(async signal => {
  const group = await peopleApi.createGroup(name.value.trim(), signal)
  if (signal.aborted) return
  making.value = false
  name.value = ''
  void groups.load()
  await router.push({ name: 'groups', params: { groupId: group.id } })
}, 'commonSaveError')
</script>

<template>
  <PageFrame :title="i18n.t('navGroups')" :description="i18n.t('groupsIntro')" :covered="!!groupId">
    <template #actions>
      <Dialog v-if="organization.may('groups.create')" v-model:open="making">
        <DialogTrigger as-child><Button type="button"><Plus aria-hidden="true" />{{ i18n.t('managerNewGroup') }}</Button></DialogTrigger>
        <DialogContent>
          <form class="grid gap-5" @submit.prevent="name.trim() && create()">
            <DialogHeader><DialogTitle>{{ i18n.t('managerNewGroup') }}</DialogTitle><DialogDescription>{{ i18n.t('groupsNoneDetail') }}</DialogDescription></DialogHeader>
            <Field><FieldLabel :for="`${id}-name`">{{ i18n.t('managerGroupName') }}</FieldLabel><Input :id="`${id}-name`" v-model="name" dir="auto" autocomplete="off" required :maxlength="peopleLimits.groupName" :disabled="busy" /></Field>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            <DialogFooter><Button type="submit" :disabled="busy || !name.trim()">{{ i18n.t('managerCreateGroup') }}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </template>
    <ListDetail :open="!!groupId" :label="i18n.t('navGroups')">
      <PagedRows v-slot="{ rows }" :list="groups" :empty="{ title: 'groupsNone', detail: 'groupsNoneDetail' }">
        <RowList>
          <li v-for="group in rows" :key="group.id">
            <ListRow :to="{ name: 'groups', params: { groupId: group.id } }" :current="group.id === groupId">
              <template #media><domain.group class="size-5 shrink-0" aria-hidden="true" /></template>
              <bdi>{{ group.name }}</bdi>
            </ListRow>
          </li>
        </RowList>
      </PagedRows>
      <template #detail><GroupPanel v-if="groupId" :key="groupId" :group-id="groupId" @changed="groups.load()" /></template>
    </ListDetail>
  </PageFrame>
</template>
