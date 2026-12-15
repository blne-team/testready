<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

defineProps<{ message?: RequestMessage | null; unavailable?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="flex flex-1 flex-col items-start justify-center gap-3 p-4">
    <WorkspaceNotice v-if="unavailable || message" :text="i18n.t(unavailable ? 'learningUnavailable' : message!)" tone="error">
      <Button v-if="!unavailable" variant="outline" size="sm" @click="emit('retry')">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-else />
  </div>
</template>
