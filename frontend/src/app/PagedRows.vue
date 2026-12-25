<script setup lang="ts" generic="Row">
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import type { useList } from './data'
import RetryNotice from './RetryNotice.vue'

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
    <RetryNotice v-if="list.message.value" :message="list.message.value" :busy="list.busy.value" @retry="list.retry" />
    <LoadingState v-else-if="!list.rows.value" />
    <Button v-else-if="list.more.value" variant="outline" class="justify-self-start pointer-coarse:h-11" :disabled="list.busy.value" @click="list.next">{{ i18n.t('savedMore') }}</Button>
  </div>
</template>
