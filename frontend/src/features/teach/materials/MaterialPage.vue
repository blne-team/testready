<script setup lang="ts">
import { newId } from '@testready/shared'
import { useRead } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import { useAssistantPlace } from '@/assistant/place'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/page/PageFrame.vue'
import { materialsApi } from './api'
import MaterialEditor from './MaterialEditor.vue'

/** A study material as those who prepare it work on it: one there is (`materialId`), or a new one of a course (`courseId`). */
const props = defineProps<{ materialId?: string; courseId?: string }>()
const i18n = useI18nStore()
const id = props.materialId ?? newId()
const read = useRead(() => props.courseId ? materialsApi.begun(id, props.courseId) : materialsApi.one(id))
const { value: record, message, failure, busy } = read
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'material', id: props.materialId ?? null }, label: record.value?.title || undefined }))
</script>

<template>
  <MaterialEditor v-if="record" :record="record" :read="read" />
  <PageFrame v-else width="reading" :trail="[{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }]">
    <ReadState :value="record" :message="failure?.status === 404 ? 'materialUnavailable' : message" :busy="busy" @retry="read.retry()" />
  </PageFrame>
</template>
