<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import type { RequestMessage } from './useRequestTask'

/** What went wrong with a read, and the way to try it again, or what to do instead where trying again would not help. */
defineProps<{ message: RequestMessage; busy?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <WorkspaceNotice tone="error" :text="i18n.t(message)">
    <slot><Button type="button" variant="outline" size="sm" :disabled="busy" @click="emit('retry')">{{ i18n.t('commonRetry') }}</Button></slot>
  </WorkspaceNotice>
</template>
