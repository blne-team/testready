<script setup lang="ts" generic="Row">
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/notices/LoadingState.vue'
import type { useList } from './data'
import MoreRows from './MoreRows.vue'

/**
 * A list read a page at a time, in each of its states: loading, failed with a way to try again, empty with what to do
 * about it (`empty`, and the `empty` slot for an action), and its rows with more to show.
 */
defineProps<{ list: ReturnType<typeof useList<Row>>; empty: { title: TextKey; detail?: TextKey } }>()
defineSlots<{ default: (props: { rows: Row[] }) => unknown; empty?: () => unknown }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="grid gap-4">
    <template v-if="list.rows.value">
      <slot v-if="list.rows.value.length" :rows="list.rows.value" />
      <Empty v-else class="border">
        <EmptyHeader>
          <EmptyTitle>{{ i18n.t(empty.title) }}</EmptyTitle>
          <EmptyDescription v-if="empty.detail">{{ i18n.t(empty.detail) }}</EmptyDescription>
        </EmptyHeader>
        <slot name="empty" />
      </Empty>
    </template>
    <LoadingState v-if="!list.rows.value && !list.message.value" />
    <MoreRows v-else :list="list" />
  </div>
</template>
