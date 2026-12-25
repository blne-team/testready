<script setup lang="ts">
import { computed } from 'vue'
import AskForAccess from '@/app/access/AskForAccess.vue'
import { coursePage } from '@/app/content/courses'
import { useRead } from '@/app/requests/data'
import ExamRows from '@/app/content/ExamRows.vue'
import ReadState from '@/app/requests/ReadState.vue'
import SetRows from '@/app/content/SetRows.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import PageSection from '@/ui/page/PageSection.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import CourseCounts from './CourseCounts.vue'
import HomeToggle from './HomeToggle.vue'
import LearningNext from '../overview/LearningNext.vue'
import LearningParts from '../overview/LearningParts.vue'
import LearningRow from '../overview/LearningRow.vue'
import MaterialRows from '../materials/MaterialRows.vue'

/**
 * A course: what it is, its learning paths, practice sets, exams and study materials. One with a single path shows that path as its own; one
 * that does not open for the person says how to get in.
 */
const props = defineProps<{ courseId: string }>()
const i18n = useI18nStore()
const { value: read, message, failure, retry } = useRead(() => coursePage(props.courseId))

const course = computed(() => read.value?.course)
const path = computed(() => read.value?.path)
/** The paths listed: the others beside the one the page shows, which are the person's own. */
const paths = computed(() => read.value?.paths.items.filter(({ id }) => id !== path.value?.id) ?? [])
const more = (kind: string) => ({ name: 'explore', query: { kind, course: props.courseId } })
</script>

<template>
  <PageFrame :trail="[{ to: { name: 'explore' }, label: i18n.t('navExplore') }]" :title="course?.title" content>
    <template v-if="course?.subject" #above><RouterLink class="hover:underline" :to="{ name: 'explore', query: { subject: course.subject.id } }"><ContentName>{{ course.subject.name }}</ContentName></RouterLink></template>
    <template v-if="course && course.opens !== 'none'" #actions><HomeToggle :course="course" /></template>
    <template v-if="course" #below>
      <p v-if="course.summary" class="max-w-prose wrap-anywhere"><ContentName>{{ course.summary }}</ContentName></p>
      <CourseCounts :counts="course.counts" />
      <LearningNext v-if="path" :overview="path" />
    </template>
    <ReadState v-slot="{ value }" :value="read" :message="failure?.status === 404 ? 'courseUnavailable' : message" @retry="retry">
      <WorkspaceNotice v-if="value.course.opens !== 'whole'" :text="value.course.note || i18n.t(value.course.opens === 'part' ? 'coursePartNote' : 'courseLockedNote')" />
      <AskForAccess v-if="value.course.opens !== 'whole'" :item="courseId" />
      <component :is="value.path ? LearningParts : 'div'" v-bind="value.path ? { overview: value.path } : { class: 'grid gap-8' }">
        <PageSection v-if="paths.length" :title="i18n.t(value.path ? 'learningMadeByYou' : 'learningPlural')">
          <RowList><li v-for="learning in paths" :key="learning.id"><LearningRow :learning="learning" /></li></RowList>
          <Button v-if="value.paths.nextCursor" variant="outline" class="justify-self-start" as-child><RouterLink :to="more('paths')">{{ i18n.t('savedMore') }}</RouterLink></Button>
        </PageSection>
        <PageSection v-if="value.sets.items.length" :title="i18n.t('savedPracticeTitle')">
          <SetRows :sets="value.sets.items" />
          <Button v-if="value.sets.nextCursor" variant="outline" class="justify-self-start" as-child><RouterLink :to="more('sets')">{{ i18n.t('savedMore') }}</RouterLink></Button>
        </PageSection>
        <PageSection v-if="value.exams.items.length" :title="i18n.t('navExams')">
          <ExamRows :exams="value.exams.items" />
          <Button v-if="value.exams.nextCursor" variant="outline" class="justify-self-start" as-child><RouterLink :to="more('exams')">{{ i18n.t('savedMore') }}</RouterLink></Button>
        </PageSection>
        <PageSection v-if="value.materials.items.length" :title="i18n.t('materialLibrary')">
          <MaterialRows :materials="value.materials.items" />
          <Button v-if="value.materials.nextCursor" variant="outline" class="justify-self-start" as-child><RouterLink :to="more('materials')">{{ i18n.t('savedMore') }}</RouterLink></Button>
        </PageSection>
      </component>
    </ReadState>
  </PageFrame>
</template>
