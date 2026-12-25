<script setup lang="ts">
import { ref, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { accessRequestLimits, type AccessRequest } from '@testready/shared'
import { useList, useSave } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import PagedRows from '@/app/requests/PagedRows.vue'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import { peopleApi } from '../api'
import GiveRoleDialog from '../roles/GiveRoleDialog.vue'
import { placeWords, type RolePlace } from '@/app/access/accessWords'

/** Who asks for what, for the staff who may give it: they let someone in with a role, or decline and say why. */
const i18n = useI18nStore()
const organization = useOrganization()
const id = useId()
const keyOf = ({ member, item }: AccessRequest) => `${member.id} ${item.id}`
const list = useList(peopleApi.requests, { idOf: keyOf })
// The count beside the page's name was read as the organization opened: it follows what is listed here.
watch(list.rows, rows => { if (rows) organization.countRequests(rows.length, !list.more.value) }, { immediate: true })

const declining = shallowRef<AccessRequest>()
const asking = ref(false)
const reason = ref('')
const { busy, message, save, clear } = useSave((request: AccessRequest, signal) => peopleApi.decline(request, reason.value.trim(), signal), {
  onSaved() {
    asking.value = false
    toast.success(i18n.t('requestWasDeclined'))
  },
})
function consider(request: AccessRequest) {
  declining.value = request
  reason.value = ''
  clear()
  asking.value = true
}
</script>

<template>
  <PageFrame :title="i18n.t('navRequests')" :description="i18n.t('requestsIntro')">
    <PagedRows v-slot="{ rows }" :list="list" :empty="{ title: 'requestsNone', detail: 'requestsNoneDetail' }">
      <RowList>
        <li v-for="request in rows" :key="keyOf(request)">
          <ListRow>
            <bdi>{{ request.member.name }}</bdi>
            <template #detail>
              <span class="block"><template v-if="request.item.id !== request.course.id">{{ i18n.t(placeWords[request.item.kind as RolePlace]) }} · <bdi>{{ request.item.name }}</bdi> · </template><bdi>{{ request.course.title }}</bdi> · {{ i18n.d(request.askedAt, 'date') }}</span>
              <span v-if="request.words" class="mt-1 block whitespace-pre-line text-foreground"><bdi>{{ request.words }}</bdi></span>
            </template>
            <template #end>
              <div class="flex flex-wrap gap-2">
                <GiveRoleDialog :to="{ id: request.member.id, kind: 'space', name: request.member.name }" :at="request.item" />
                <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="consider(request)">{{ i18n.t('requestDecline') }}<span class="sr-only">: {{ request.member.name }}</span></Button>
              </div>
            </template>
          </ListRow>
        </li>
      </RowList>
    </PagedRows>
    <Dialog v-model:open="asking">
      <DialogContent v-if="declining" class="sm:max-w-md">
        <form class="grid gap-5" @submit.prevent="save(declining)">
          <DialogHeader>
            <DialogTitle>{{ i18n.t('requestDeclineNamed', { name: declining.member.name }) }}</DialogTitle>
            <DialogDescription>{{ i18n.t('requestDeclineEffect', accessRequestLimits.againAfterDays) }}</DialogDescription>
          </DialogHeader>
          <Field><FieldLabel :for="`${id}-reason`">{{ i18n.t('requestReason') }}</FieldLabel><Textarea :id="`${id}-reason`" v-model="reason" dir="auto" rows="3" :maxlength="accessRequestLimits.words" :disabled="busy" /></Field>
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
          <DialogFooter>
            <DialogClose as-child><Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button></DialogClose>
            <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('requestDecline') }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </PageFrame>
</template>
