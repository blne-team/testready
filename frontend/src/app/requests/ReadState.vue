<script setup lang="ts" generic="Value">
import LoadingState from '@/ui/notices/LoadingState.vue'
import RetryNotice from './RetryNotice.vue'
import type { RequestMessage } from './useRequestTask'

/**
 * What a page or panel reads as it opens, in each of its states: loading, failed with a way on (`instead` where trying
 * again would not help), and read, when the slot shows the `value`. One read earlier stays while a newer read fails.
 */
defineProps<{ value: Value | undefined; message?: RequestMessage | null; busy?: boolean; loading?: string }>()
const emit = defineEmits<{ retry: [] }>()
defineSlots<{ default: (props: { value: NonNullable<Value> }) => unknown; instead?: () => unknown }>()
</script>

<template>
  <RetryNotice v-if="message" :message="message" :busy="busy" @retry="emit('retry')"><template v-if="$slots.instead" #default><slot name="instead" /></template></RetryNotice>
  <LoadingState v-else-if="value === undefined" :label="loading" />
  <slot v-if="value !== undefined && value !== null" :value="value" />
</template>
