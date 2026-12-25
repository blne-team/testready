<script setup lang="ts">
import { useOrganizationQuery } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/PageFrame.vue'
import { questionsApi } from './api'
import SetEditor from './SetEditor.vue'

/** A practice set as those who prepare it see it, once every question of it is read. */
const props = defineProps<{ setId: string }>()
const i18n = useI18nStore()
const read = useOrganizationQuery(['teach', 'set', props.setId], signal => questionsApi.set(props.setId, signal))
const { value: whole, busy, message, failure } = read
</script>

<template>
  <SetEditor v-if="whole" :whole="whole" :read="read" />
  <PageFrame v-else :trail="[{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }]">
    <ReadState :value="whole" :message="failure?.status === 404 ? 'practiceSetUnavailable' : message" :busy="busy" @retry="read.retry()" />
  </PageFrame>
</template>
