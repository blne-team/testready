<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useQueryCache } from '@pinia/colada'
import { ExternalLink, Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { learningLimits, practiceSetLimits } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery, useSave } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import StateBadge from '@/app/StateBadge.vue'
import { useAssistantPlace } from '@/assistant/place'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import ContentName from '@/ui/ContentName.vue'
import PageFrame from '@/ui/PageFrame.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { teachApi } from './api'
import CourseAbout from './CourseAbout.vue'
import CourseItems from './CourseItems.vue'
import NameDialog from './NameDialog.vue'

/** A course as those who prepare it see it: where it stands with its learners, and what is in it, a kind at a time. */
const tabs = { lessons: { label: 'teachLessons', count: 'learnings' }, questions: { label: 'teachQuestions', count: 'practiceSets' }, exams: { label: 'navExams', count: 'exams' }, materials: { label: 'teachMaterials', count: 'materials' }, details: { label: 'teachDetails', count: null } } as const satisfies Record<string, { label: TextKey; count: string | null }>
type Tab = keyof typeof tabs
const props = defineProps<{ courseId: string; tab?: string }>()
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const queries = useQueryCache()
const { value: read, busy, message, failure, retry } = useOrganizationQuery(['teach', 'course', props.courseId], signal => teachApi.course(props.courseId, signal))
const course = computed(() => read.value?.collection)
const shown = computed<Tab>(() => props.tab && props.tab in tabs ? props.tab as Tab : 'lessons')
const may = (permission: 'content.write' | 'content.publish') => !!course.value?.can.includes(permission)
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'course', id: props.courseId }, label: course.value?.title }))

const renew = () => queries.invalidateQueries({ key: organizationKey(organization.current?.organization.id, ['teach']) })
const opening = useSave((open: boolean, signal) => teachApi.open(props.courseId, open, signal), {
  onSaved(_course, open) {
    void renew()
    toast.success(i18n.t(open ? 'teachCourseOpen' : 'teachCourseClosed'), open ? { action: { label: i18n.t('commonUndo'), onClick: () => opening.save(false) } } : undefined)
  },
})
const to = (name: string, params: Record<string, string>) => ({ name, params })
</script>

<template>
  <PageFrame :trail="[{ to: { name: 'teaching' }, label: i18n.t('teachCourses') }]" :title="course?.title" content>
    <template v-if="course" #actions>
      <Button v-if="course.state === 'published'" variant="ghost" as-child><RouterLink :to="to('course', { courseId })"><ExternalLink aria-hidden="true" />{{ i18n.t('teachAsLearner') }}</RouterLink></Button>
      <template v-if="may('content.publish')">
        <ConfirmAction v-if="course.state === 'published'" :title="i18n.t('teachCloseCourse')" :target="course.title" :description="i18n.t('teachCloseEffect')" :confirm-label="i18n.t('teachCloseCourse')" :busy="opening.busy.value"
          @confirm="done => { opening.save(false); done() }"><Button type="button" variant="outline">{{ i18n.t('teachCloseCourse') }}</Button></ConfirmAction>
        <Button v-else type="button" :disabled="opening.busy.value" @click="opening.save(true)">{{ i18n.t('teachPublishCourse') }}</Button>
      </template>
    </template>
    <template v-if="course" #below>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"><StateBadge :state="course.state" /><span v-if="course.state === 'published'">{{ i18n.t('teachLearners', { n: i18n.n(course.learners) }, course.learners) }}</span></div>
      <p v-if="course.summary" class="max-w-prose wrap-anywhere"><ContentName>{{ course.summary }}</ContentName></p>
      <WorkspaceNotice v-if="opening.message.value" tone="error" :text="i18n.t(opening.message.value)" />
    </template>
    <ReadState v-slot="{ value }" :value="course" :message="failure?.status === 404 ? 'courseUnavailable' : message" :busy="busy" @retry="retry">
      <div class="grid gap-6">
        <nav class="-mx-1 flex gap-1 overflow-x-auto border-b px-1" :aria-label="value.title">
          <RouterLink v-for="(entry, name) in tabs" :key="name" :to="to('teach-course', { courseId, tab: name })" replace :aria-current="shown === name ? 'page' : undefined"
            class="flex min-h-11 shrink-0 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:border-primary aria-[current=page]:text-foreground">
            {{ i18n.t(entry.label) }}<span v-if="entry.count" class="tabular-nums">{{ i18n.n(value.counts[entry.count]) }}</span>
          </RouterLink>
        </nav>
        <section v-if="shown === 'lessons'" class="grid gap-4" :aria-label="i18n.t('teachLessons')">
          <NameDialog v-if="may('content.write')" :label="i18n.t('teachNewPath')" :intro="i18n.t('teachNoPaths')" :max="learningLimits.title" :make="(name, signal) => teachApi.addLearning(courseId, name, signal)"
            @made="({ learning }) => router.push(to('teach-learning', { learningId: learning.id }))" />
          <CourseItems :read="teachApi.learnings(courseId)" :to="row => to('teach-learning', { learningId: row.id })" :says="row => i18n.t('teachLive', { done: i18n.n(row.publishedLectures), n: i18n.n(row.lectures) })" none="teachNoPaths" />
        </section>
        <section v-else-if="shown === 'questions'" class="grid gap-4" :aria-label="i18n.t('teachQuestions')">
          <NameDialog v-if="may('content.write')" :label="i18n.t('teachNewSet')" :intro="i18n.t('teachCourseIntro')" :max="practiceSetLimits.title" :make="(name, signal) => teachApi.addSet(courseId, name, signal)"
            @made="({ practiceSet }) => router.push(to('teach-set', { setId: practiceSet.id }))" />
          <CourseItems :read="teachApi.sets(courseId)" :to="row => to('teach-set', { setId: row.id })" :says="row => i18n.t('teachAsked', { n: i18n.n(row.questionCount) }, row.questionCount)" none="teachNoSets" />
        </section>
        <section v-else-if="shown === 'exams'" class="grid gap-4" :aria-label="i18n.t('navExams')">
          <Button v-if="may('content.write')" variant="outline" class="justify-self-start" as-child><RouterLink :to="to('teach-exam-new', { courseId })"><Plus aria-hidden="true" />{{ i18n.t('teachNewExam') }}</RouterLink></Button>
          <CourseItems :read="teachApi.exams(courseId)" :to="row => to('teach-exam', { examId: row.id })" :says="row => i18n.t('teachAsked', { n: i18n.n(row.questionCount) }, row.questionCount)" none="teachNoExams" />
        </section>
        <section v-else-if="shown === 'materials'" class="grid gap-4" :aria-label="i18n.t('teachMaterials')">
          <Button v-if="may('content.write')" variant="outline" class="justify-self-start" as-child><RouterLink :to="to('teach-material-new', { courseId })"><Plus aria-hidden="true" />{{ i18n.t('teachNewMaterial') }}</RouterLink></Button>
          <CourseItems :read="teachApi.materials(courseId)" :to="row => to('teach-material', { materialId: row.id })" none="teachNoMaterials" />
        </section>
        <CourseAbout v-else :course="value" :locked="!may('content.write')" @saved="renew" />
      </div>
    </ReadState>
  </PageFrame>
</template>
