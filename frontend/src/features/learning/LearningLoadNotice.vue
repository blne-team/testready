<script setup lang="ts">
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

defineProps<{ message?: MessageKey | null; unavailable?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="flex flex-1 flex-col items-start justify-center gap-3 p-4">
    <WorkspaceNotice v-if="unavailable || message" :text="i18n.t(unavailable ? 'learningUnavailable' : message!)" tone="error">
      <Button v-if="!unavailable" variant="outline" size="sm" @click="emit('retry')">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <p v-else class="flex items-center gap-2 text-muted-foreground" role="status"><Spinner />{{ i18n.t('learningLoading') }}</p>
  </div>
</template>
