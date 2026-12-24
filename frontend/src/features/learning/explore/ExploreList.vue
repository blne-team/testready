<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronRight, Lock } from '@lucide/vue'
import { noSubject, type Course, type CourseFilter, type CourseList, type FoundLecture, type LearnerExam, type LearnerMaterial, type LearnerSet, type StudiedLearning, type SubjectCourses } from '@testready/shared'
import { readList, type ListKind } from '@/app/courses'
import ExamRows from '@/app/ExamRows.vue'
import { useHomeChoice } from '@/app/homeChoice'
import { usePagedList, type ListPage } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import SetRows from '@/app/SetRows.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import { grouped } from '@/ui/grouped'
import ListRow from '@/ui/ListRow.vue'
import PageSection from '@/ui/PageSection.vue'
import RowList from '@/ui/RowList.vue'
import { Button } from '@/ui/components/button'
import CourseCards from '../CourseCards.vue'
import LearningRow from '../LearningRow.vue'
import MaterialRows from '../materials/MaterialRows.vue'

/** What Explore found of one kind. The page makes another when what is looked for changes. */
const props = defineProps<{ kind: ListKind; filter: CourseFilter }>()
const emit = defineEmits<{ subjects: [subjects: SubjectCourses[]] }>()
const i18n = useI18nStore()
const router = useRouter()

type Row = Course | FoundLecture | StudiedLearning | LearnerSet | LearnerExam | LearnerMaterial
const list = usePagedList('items', readList(props.kind, props.filter) as (cursor: string | null, signal: AbortSignal) => Promise<ListPage<'items', Row>>, {
  onPage: page => { const { subjects } = page as Partial<CourseList>; if (subjects) emit('subjects', subjects) },
})
onMounted(list.load)
/** A course changed on the person's Home is shown as it is now. */
useHomeChoice().onChanged(course => { list.rows.value = list.rows.value?.map(row => row.id === course.id ? course : row) })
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
      <ExamRows v-else-if="kind === 'exams'" :exams="rows as LearnerExam[]" course @changed="list.load" />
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
