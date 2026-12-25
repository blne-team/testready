<script setup lang="ts">
import { useRouter } from 'vue-router'
import { ChevronRight, Lock } from '@lucide/vue'
import { noSubject, type Course, type CourseFilter, type FoundLecture, type LearnerExam, type LearnerMaterial, type LearnerSet, type StudiedLearning } from '@testready/shared'
import { courseList, type ListKind } from '@/app/content/courses'
import { useList, type List } from '@/app/requests/data'
import ExamRows from '@/app/content/ExamRows.vue'
import PagedRows from '@/app/requests/PagedRows.vue'
import SetRows from '@/app/content/SetRows.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import { grouped } from '@/ui/lists/grouped'
import ListRow from '@/ui/lists/ListRow.vue'
import PageSection from '@/ui/page/PageSection.vue'
import RowList from '@/ui/lists/RowList.vue'
import { Button } from '@/ui/components/button'
import CourseCards from '../course/CourseCards.vue'
import LearningRow from '../overview/LearningRow.vue'
import MaterialRows from '../materials/MaterialRows.vue'

/** What Explore found of one kind. The page makes another when what is looked for changes. */
const props = defineProps<{ kind: ListKind; filter: CourseFilter }>()
const i18n = useI18nStore()
const router = useRouter()

type Row = Course | FoundLecture | StudiedLearning | LearnerSet | LearnerExam | LearnerMaterial
const list = useList<Row>(() => courseList(props.kind, props.filter) as List<Row>)
const subjectOf = ({ subject }: Course) => subject ?? { id: noSubject, name: i18n.t('exploreNoSubject') }
</script>

<template>
  <PagedRows :list="list" :empty="{ title: 'exploreNone', detail: 'exploreNoneDetail' }">
    <template #default="{ rows }">
      <div v-if="kind === 'courses'" class="grid gap-8">
        <PageSection v-for="{ group, rows: courses } in grouped(rows as Course[], subjectOf)" :key="group.id">
          <template #title><bdi>{{ group.name }}</bdi></template>
          <CourseCards :courses="courses" />
        </PageSection>
      </div>
      <SetRows v-else-if="kind === 'sets'" :sets="rows as LearnerSet[]" course />
      <ExamRows v-else-if="kind === 'exams'" :exams="rows as LearnerExam[]" course />
      <MaterialRows v-else-if="kind === 'materials'" :materials="rows as LearnerMaterial[]" course />
      <RowList v-else-if="kind === 'paths'"><li v-for="learning in rows as StudiedLearning[]" :key="learning.id"><LearningRow :learning="learning" /></li></RowList>
      <RowList v-else>
        <li v-for="lecture in rows as FoundLecture[]" :key="lecture.id">
          <!-- One that does not open leads to its course, which says how to get in. -->
          <ListRow :to="lecture.opens ? { name: 'lecture', params: { learningId: lecture.learning.id, lectureId: lecture.id } } : { name: 'course', params: { courseId: lecture.course.id } }">
            <ContentName>{{ lecture.title }}</ContentName>
            <template #detail><ContentName>{{ lecture.course.title }}</ContentName></template>
            <template #end><component :is="lecture.opens ? ChevronRight : Lock" class="size-5 text-muted-foreground" :class="lecture.opens && 'rtl:rotate-180'" role="img" :aria-hidden="lecture.opens || undefined" :aria-label="lecture.opens ? undefined : i18n.t('courseLocked')" /></template>
          </ListRow>
        </li>
      </RowList>
    </template>
    <template #empty><Button variant="outline" @click="router.replace({ query: {} })">{{ i18n.t('exploreClear') }}</Button></template>
  </PagedRows>
</template>
