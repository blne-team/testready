<script setup lang="ts">
import { computed } from 'vue'
import { useOrganizationQuery } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import PageFrame from '@/ui/PageFrame.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { questionsApi } from './api'
import ExamEditor from './ExamEditor.vue'
import { useCourseTrail } from '../useCourseTrail'

/** An exam as those who prepare it see it, or a new one of the course in the address. */
const props = defineProps<{ examId?: string; courseId?: string }>()
const i18n = useI18nStore()
const found = props.examId ? useOrganizationQuery(['teach', 'exam', props.examId], signal => questionsApi.exam(props.examId!, signal)) : undefined
const making = props.courseId ? useCourseTrail(props.courseId, 'exams') : undefined
const read = found ?? making!.read
const exam = computed(() => found?.value.value?.exam)
const course = computed(() => making?.course.value)
const mayMake = computed(() => !!course.value?.can.includes('content.write'))
const trail = computed(() => making?.trail.value ?? [{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }])
const missing = computed(() => read.failure.value?.status === 404 ? found ? 'examUnavailable' : 'courseUnavailable' : read.message.value)
</script>

<template>
  <ExamEditor v-if="exam" :exam="exam" :course-id="exam.collectionId" :read="read" />
  <ExamEditor v-else-if="course && mayMake" :course-id="course.id" :read="read" />
  <PageFrame v-else :trail="trail">
    <WorkspaceNotice v-if="course" :text="i18n.t('workspaceActionDenied')" />
    <ReadState v-else :value="undefined" :message="missing" :busy="read.busy.value" @retry="read.retry()" />
  </PageFrame>
</template>
