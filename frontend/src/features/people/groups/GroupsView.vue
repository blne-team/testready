<script setup lang="ts">
import { ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { Plus } from '@lucide/vue'
import { peopleLimits } from '@testready/shared'
import { useList, useSave } from '@/app/requests/data'
import { memberGroups } from '@/app/access/groups'
import { useOrganization } from '@/app/access/organization'
import PagedRows from '@/app/requests/PagedRows.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListDetail from '@/ui/lists/ListDetail.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { peopleApi } from '../api'
import EveryonePanel from './EveryonePanel.vue'
import GroupPanel from './GroupPanel.vue'

/** Everyone, and the groups there are, with the one chosen beside them. `everyone` stands for the group that nobody is put in. */
defineProps<{ groupId?: string }>()
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const id = useId()
const groups = useList(memberGroups)

const making = ref(false)
const name = ref('')
const { busy, message, save } = useSave((called: string, signal) => peopleApi.createGroup(called, signal), {
  async onSaved({ id: groupId }) {
    making.value = false
    name.value = ''
    await router.push({ name: 'groups', params: { groupId } })
  },
})
</script>

<template>
  <PageFrame :title="i18n.t('navGroups')" :description="i18n.t('groupsIntro')" :covered="!!groupId">
    <template #actions>
      <Dialog v-if="organization.may('groups.create')" v-model:open="making">
        <DialogTrigger as-child><Button type="button"><Plus aria-hidden="true" />{{ i18n.t('managerNewGroup') }}</Button></DialogTrigger>
        <DialogContent>
          <form class="grid gap-5" @submit.prevent="name.trim() && save(name.trim())">
            <DialogHeader><DialogTitle>{{ i18n.t('managerNewGroup') }}</DialogTitle><DialogDescription>{{ i18n.t('groupsNoneDetail') }}</DialogDescription></DialogHeader>
            <Field><FieldLabel :for="`${id}-name`">{{ i18n.t('managerGroupName') }}</FieldLabel><Input :id="`${id}-name`" v-model="name" dir="auto" autocomplete="off" required :maxlength="peopleLimits.groupName" :disabled="busy" /></Field>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            <DialogFooter><Button type="submit" :disabled="busy || !name.trim()">{{ i18n.t('managerCreateGroup') }}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </template>
    <ListDetail :open="!!groupId" :label="i18n.t('navGroups')">
      <div class="grid gap-6">
        <RowList v-if="organization.may('access.read')">
          <li>
            <ListRow :to="{ name: 'groups', params: { groupId: 'everyone' } }" :current="groupId === 'everyone'">
              <template #media><domain.accounts class="size-5 shrink-0" aria-hidden="true" /></template>
              {{ i18n.t('everyone') }}
            </ListRow>
          </li>
        </RowList>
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
      </div>
      <template #detail><EveryonePanel v-if="groupId === 'everyone'" /><GroupPanel v-else-if="groupId" :key="groupId" :group-id="groupId" /></template>
    </ListDetail>
  </PageFrame>
</template>
