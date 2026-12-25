<script setup lang="ts">
import { onMounted, useId } from 'vue'
import { Trash2 } from '@lucide/vue'
import type { AssistantConversation } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import PagedRows from '@/app/PagedRows.vue'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Label } from '@/ui/components/label'
import { Switch } from '@/ui/components/switch'
import { assistantApi } from './api'
import { useAssistant } from './useAssistant'

/** The person's earlier conversations, to go on with or delete, and whether their organization may look at copies of them. */
const emit = defineEmits<{ chosen: [] }>()
const id = useId()
const i18n = useI18nStore()
const organization = useOrganization()
const assistant = useAssistant()
const list = usePagedList('items', assistantApi.list)
onMounted(list.load)
const { busy, message, run } = useRequestTask()
const choose = ({ id }: AssistantConversation) => run(async signal => {
  await assistant.read(id, signal)
  if (!signal.aborted) emit('chosen')
}, 'requestLoadFailed')
const remove = ({ id }: AssistantConversation, close: () => void) => run(async signal => {
  await assistantApi.remove(id, signal)
  if (signal.aborted) return
  close()
  if (assistant.conversation === id) assistant.begin()
  await list.load()
}, 'commonSaveError')
const keep = (on: boolean) => run(async signal => {
  await assistantApi.keep(on, signal)
  if (!signal.aborted) organization.setSaveConversations(on)
}, 'commonSaveError')
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4">
    <WorkspaceNotice v-if="message" tone="error" class="mb-3" :text="i18n.t(message)" />
    <PagedRows v-slot="{ rows }" :list="list" :empty="{ title: 'assistantPastNone' }">
      <RowList>
        <li v-for="row in rows" :key="row.id" class="flex items-center">
          <ListRow action class="flex-1" :disabled="busy" :current="row.id === assistant.conversation" @choose="choose(row)"><bdi>{{ row.title }}</bdi><template #detail>{{ i18n.d(row.updatedAt, 'date') }}</template></ListRow>
          <ConfirmAction destructive :title="i18n.t('assistantDelete')" :target="row.title" :description="i18n.t('assistantDeleteEffect')" :confirm-label="i18n.t('assistantDelete')" :busy="busy" @confirm="close => remove(row, close)">
            <Button type="button" variant="ghost" size="icon" class="mx-1 shrink-0 pointer-coarse:size-11" :aria-label="`${i18n.t('assistantDelete')} · ${row.title}`"><Trash2 aria-hidden="true" /></Button>
          </ConfirmAction>
        </li>
      </RowList>
    </PagedRows>
    <div class="mt-6 flex items-start gap-3 border-t pt-4">
      <Switch :id="`${id}-keep`" class="mt-0.5" :model-value="organization.current?.member.saveConversations" :disabled="busy" :aria-describedby="`${id}-keep-hint`" @update:model-value="keep" />
      <div class="grid gap-1">
        <Label :for="`${id}-keep`" class="leading-normal">{{ i18n.t('assistantKeep') }}</Label>
        <p :id="`${id}-keep-hint`" class="text-sm text-muted-foreground">{{ i18n.t('assistantKeepHint') }}</p>
      </div>
    </div>
  </div>
</template>
