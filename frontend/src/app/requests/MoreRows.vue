<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import type { useList } from './data'
import RetryNotice from './RetryNotice.vue'

/** What comes after the rows of a list that is read a page at a time: more of them, or why they did not come and a way to try again. */
defineProps<{ list: Pick<ReturnType<typeof useList>, 'more' | 'busy' | 'message' | 'next' | 'retry'> }>()
const i18n = useI18nStore()
</script>

<template>
  <RetryNotice v-if="list.message.value" :message="list.message.value" :busy="list.busy.value" @retry="list.retry" />
  <Button v-else-if="list.more.value" type="button" variant="outline" class="justify-self-start pointer-coarse:h-11" :disabled="list.busy.value" @click="list.next">{{ i18n.t('savedMore') }}</Button>
</template>
