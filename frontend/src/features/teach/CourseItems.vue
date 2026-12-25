<script setup lang="ts" generic="Row extends { id: string; title: string } & Authoring">
import { onMounted, watch } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import type { Authoring, ItemPage } from '@testready/shared'
import ChangedBy from '@/app/ChangedBy.vue'
import PagedRows from '@/app/PagedRows.vue'
import { usePagedList } from '@/app/paging'
import StateBadge from '@/app/StateBadge.vue'
import { useAssistant } from '@/assistant/useAssistant'
import type { TextKey } from '@/i18n/messages'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'

/** What a course has of one kind: each with where it stands, how much is in it (`says`) and who changed it last. */
const props = defineProps<{ read: (cursor: string | null, signal: AbortSignal) => Promise<ItemPage<Row>>; to: (row: Row) => RouteLocationRaw; says?: (row: Row) => string; none: TextKey; noneDetail?: TextKey }>()
defineSlots<{ empty?: () => unknown }>()
const list = usePagedList('items', props.read)
const assistant = useAssistant()
onMounted(list.load)
watch(() => assistant.lastChange, change => { if (change?.item) void list.load() })
</script>

<template>
  <PagedRows :list="list" :empty="{ title: none, detail: noneDetail }">
    <template #default="{ rows }">
      <RowList>
        <li v-for="row in rows" :key="row.id">
          <ListRow :to="to(row)">
            <bdi>{{ row.title }}</bdi>
            <template #detail><span v-if="says" class="block">{{ says(row) }}</span><ChangedBy v-if="row.changed" :changed="row.changed" /></template>
            <template #end><StateBadge :state="row.state" /></template>
          </ListRow>
        </li>
      </RowList>
    </template>
    <template #empty><slot name="empty" /></template>
  </PagedRows>
</template>
