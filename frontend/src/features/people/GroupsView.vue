<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { Plus } from '@lucide/vue'
import { peopleLimits } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListDetail from '@/ui/ListDetail.vue'
import PageHeader from '@/ui/PageHeader.vue'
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
const id = useId()
const groups = usePagedList('items', peopleApi.groups)
onMounted(groups.load)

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
  <div class="grid gap-6">
    <PageHeader :title="i18n.t('navGroups')" :description="i18n.t('groupsIntro')" :class="groupId && 'max-lg:hidden'">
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
    </PageHeader>
    <ListDetail :open="!!groupId" :label="i18n.t('navGroups')">
      <PagedRows v-slot="{ rows }" :list="groups" :empty="{ title: 'groupsNone', detail: 'groupsNoneDetail' }">
        <ul class="divide-y overflow-hidden rounded-xl border">
          <li v-for="group in rows" :key="group.id">
            <RouterLink :to="{ name: 'groups', params: { groupId: group.id } }" :aria-current="group.id === groupId ? 'true' : undefined"
              class="flex min-h-14 items-center gap-3 px-4 py-2.5 font-medium hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:bg-secondary aria-[current=true]:text-secondary-foreground">
              <domain.group class="size-5 shrink-0" aria-hidden="true" /><bdi class="min-w-0 wrap-anywhere">{{ group.name }}</bdi>
            </RouterLink>
          </li>
        </ul>
      </PagedRows>
      <template #detail><GroupPanel v-if="groupId" :key="groupId" :group-id="groupId" @changed="groups.load()" /></template>
    </ListDetail>
  </div>
</template>
