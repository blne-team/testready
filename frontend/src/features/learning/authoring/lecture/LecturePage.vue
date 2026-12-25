<script setup lang="ts">
import { computed } from 'vue'
import ReadState from '@/app/requests/ReadState.vue'
import RetryNotice from '@/app/requests/RetryNotice.vue'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/page/PageFrame.vue'
import { Button } from '@/ui/components/button'
import LectureDesk from './LectureDesk.vue'
import { useLectureDraft } from '../learning/workspace'

/** Reads the draft of a lecture for its author, and again whenever the assistant or this page changed it. */
const props = defineProps<{ lectureId: string }>()
const i18n = useI18nStore()
const { value: lecture, message: failed, failure, busy, retry } = useLectureDraft(props.lectureId)
const message = computed(() => failure.value?.status === 404 ? 'learningUnavailable' : failed.value)
</script>

<template>
  <div v-if="lecture" class="flex h-full min-h-0 flex-1 flex-col">
    <RetryNotice v-if="message" class="shrink-0" :message="message" :busy="busy" @retry="retry" />
    <LectureDesk :lecture="lecture" />
  </div>
  <PageFrame v-else width="narrow" class="p-4">
    <ReadState :value="undefined" :message="message" :busy="busy" @retry="retry">
      <template v-if="failure?.status === 404" #instead><Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'teaching' }">{{ i18n.t('teachCourses') }}</RouterLink></Button></template>
    </ReadState>
  </PageFrame>
</template>
