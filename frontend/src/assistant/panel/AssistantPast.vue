<script setup lang="ts">
import { computed, useId } from 'vue'
import { Trash2 } from '@lucide/vue'
import type { AssistantConversation } from '@testready/shared'
import { useList, useSave } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import PagedRows from '@/app/requests/PagedRows.vue'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Label } from '@/ui/components/label'
import { Switch } from '@/ui/components/switch'
import { assistantApi } from '../api'
import { useAssistant } from '../useAssistant'

/** The person's earlier conversations, to go on with or delete, and whether their organization may look at copies of them. */
const emit = defineEmits<{ chosen: [] }>()
const id = useId()
const i18n = useI18nStore()
const organization = useOrganization()
const assistant = useAssistant()
const list = useList(assistantApi.list)
const reading = useRequestTask()
const choose = ({ id }: AssistantConversation) => reading.run(async signal => {
  await assistant.read(id, signal)
  if (!signal.aborted) emit('chosen')
}, 'requestLoadFailed')
const removing = useSave(({ row }: { row: AssistantConversation; close: () => void }, signal) => assistantApi.remove(row.id, signal), {
  onSaved(_gone, { row, close }) {
    close()
    if (assistant.conversation === row.id) assistant.begin()
  },
})
const keeping = useSave((on: boolean, signal) => assistantApi.keep(on, signal), { onSaved: (_kept, on) => organization.setSaveConversations(on) })
const tasks = [reading, removing, keeping]
const busy = computed(() => tasks.some(task => task.busy.value))
const message = computed(() => tasks.map(task => task.message.value).find(Boolean))
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4">
    <WorkspaceNotice v-if="message" tone="error" class="mb-3" :text="i18n.t(message)" />
    <PagedRows v-slot="{ rows }" :list="list" :empty="{ title: 'assistantPastNone' }">
      <RowList>
        <li v-for="row in rows" :key="row.id" class="flex items-center">
          <ListRow action class="flex-1" :disabled="busy" :current="row.id === assistant.conversation" @choose="choose(row)"><bdi>{{ row.title }}</bdi><template #detail>{{ i18n.d(row.updatedAt, 'date') }}</template></ListRow>
          <ConfirmAction destructive :title="i18n.t('assistantDelete')" :target="row.title" :description="i18n.t('assistantDeleteEffect')" :confirm-label="i18n.t('assistantDelete')" :busy="busy" @confirm="close => removing.save({ row, close })">
            <Button type="button" variant="ghost" size="icon" class="mx-1 shrink-0 pointer-coarse:size-11" :aria-label="`${i18n.t('assistantDelete')} · ${row.title}`"><Trash2 aria-hidden="true" /></Button>
          </ConfirmAction>
        </li>
      </RowList>
    </PagedRows>
    <div class="mt-6 flex items-start gap-3 border-t pt-4">
      <Switch :id="`${id}-keep`" class="mt-0.5" :model-value="organization.current?.member.saveConversations" :disabled="busy" :aria-describedby="`${id}-keep-hint`" @update:model-value="keeping.save" />
      <div class="grid gap-1">
        <Label :for="`${id}-keep`" class="leading-normal">{{ i18n.t('assistantKeep') }}</Label>
        <p :id="`${id}-keep-hint`" class="text-sm text-muted-foreground">{{ i18n.t('assistantKeepHint') }}</p>
      </div>
    </div>
  </div>
</template>
