<script setup lang="ts">
import { useRead } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/page/PageFrame.vue'
import { questionsApi } from './api'
import SetEditor from './SetEditor.vue'

/** A practice set as those who prepare it see it, once every question of it is read. */
const props = defineProps<{ setId: string }>()
const i18n = useI18nStore()
const read = useRead(() => questionsApi.set(props.setId))
const { value: whole, busy, message, failure } = read
</script>

<template>
  <SetEditor v-if="whole" :whole="whole" :read="read" />
  <PageFrame v-else :trail="[{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }]">
    <ReadState :value="whole" :message="failure?.status === 404 ? 'practiceSetUnavailable' : message" :busy="busy" @retry="read.retry()" />
  </PageFrame>
</template>
