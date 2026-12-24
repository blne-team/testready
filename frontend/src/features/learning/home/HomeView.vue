<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { ArrowRight } from '@lucide/vue'
import { minuteMs, type AttemptStart, type LearnerHome } from '@testready/shared'
import { useAttemptStart } from '@/app/attempts'
import { learningPage } from '@/app/courses'
import { useHomeChoice } from '@/app/homeChoice'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import ReadState from '@/app/ReadState.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/ContentName.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import CourseCards from '../CourseCards.vue'
import LectureBoard from '../LectureBoard.vue'
import { provideLecturePictures } from '../lecturePictures'
import { studyApi } from '../studyApi'
import WaitingRow from './WaitingRow.vue'
import WeekPanel from './WeekPanel.vue'

/** Where a member goes on: the board they stopped at, what else waits for them, their week, and their courses. */
const i18n = useI18nStore()
const { current } = useOrganization()
const { have } = provideLecturePictures()
const home = shallowRef<LearnerHome>()
const { message, run } = useRequestTask()
const start = useAttemptStart()

const load = () => run(async signal => {
  const read = await studyApi.home(new Date().setHours(0, 0, 0, 0), signal)
  if (signal.aborted) return
  if (read.resume?.picture) have(read.resume.picture)
  home.value = read
}, 'requestLoadFailed')
onMounted(load)
useHomeChoice().onChanged(() => load())

const resume = computed(() => home.value?.resume)
const waiting = computed(() => {
  const all = home.value?.waiting
  return !!all && (all.exam !== null || all.exams.length + all.mistakes.length > 0)
})
const studied = computed(() => home.value?.week.some(day => day.lectures + day.answers > 0))
const minutes = (value: number) => i18n.t('examStartMinutes', value)

type Mistakes = LearnerHome['waiting']['mistakes'][number]
const retry = { learning: ({ place }: Mistakes) => ({ kind: 'mistakes', learningId: place.id }), set: ({ place }: Mistakes) => ({ kind: 'set', setId: place.id, mode: 'mistakes' }) } satisfies { [Kind in Mistakes['place']['kind']]: (mistakes: Mistakes) => AttemptStart }
</script>

<template>
  <PageFrame :title="i18n.t('navHome')" title-hidden>
    <ReadState v-slot="{ value: read }" :value="home" :message="message" @retry="load">
      <!-- The board itself is the way back to it. -->
      <section v-if="resume" class="grid items-center overflow-hidden rounded-2xl bg-board text-board-foreground lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-labelledby="home-resume">
        <LectureBoard v-if="resume.picture" class="rounded-none lg:order-last" :lecture="resume.lecture.id" />
        <div class="grid justify-items-start gap-3 p-6 sm:p-8" :class="resume.picture && 'max-lg:border-t max-lg:border-board-line'">
          <p class="text-sm text-board-muted"><ContentName>{{ resume.learning.course.title }}</ContentName></p>
          <h2 id="home-resume" class="text-2xl leading-tight font-semibold tracking-tight wrap-anywhere sm:text-3xl"><ContentName>{{ resume.lecture.title }}</ContentName></h2>
          <p class="text-board-muted tabular-nums">{{ resume.step ? i18n.t('homeStep', { step: resume.step, steps: resume.steps }) : i18n.t('homeNext') }}</p>
          <ProgressBar v-if="resume.step" class="bg-board-line **:data-[slot=progress-indicator]:bg-board-accent" :value="resume.step" :max="resume.steps" :label="i18n.t('learningProgress')" />
          <div class="mt-2 flex flex-wrap gap-3">
            <Button size="lg" class="bg-board-accent text-board hover:bg-board-accent/90" as-child>
              <RouterLink :to="{ name: 'lecture', params: { learningId: resume.learning.id, lectureId: resume.lecture.id } }">{{ i18n.t(resume.step ? 'homeContinue' : 'homeBegin') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
            </Button>
            <Button size="lg" variant="outline" class="border-board-line bg-transparent text-board-foreground hover:bg-board-panel hover:text-board-foreground" as-child>
              <RouterLink :to="learningPage(resume.learning)">{{ i18n.t('homeAllLectures') }}</RouterLink>
            </Button>
          </div>
        </div>
      </section>

      <div v-if="waiting || studied" class="grid items-start gap-8" :class="waiting && studied && 'lg:grid-cols-[minmax(0,1.7fr)_minmax(15rem,1fr)]'">
        <PageSection v-if="waiting" :title="i18n.t('homeWaiting')">
          <WorkspaceNotice v-if="start.message.value" tone="error" :text="i18n.t(start.message.value)" />
          <!-- What runs out comes first, then what was got wrong, then what is new. -->
          <RowList>
            <li v-if="read.waiting.exam"><WaitingRow tone="urgent" :title="read.waiting.exam.title" :detail="i18n.t('homeExamRunning', { time: minutes(Math.ceil(read.waiting.exam.remainingMs / minuteMs)) })"
              :to="{ name: 'attempt', params: { attemptId: read.waiting.exam.attemptId } }" /></li>
            <li v-for="mistakes in read.waiting.mistakes" :key="mistakes.place.id"><WaitingRow tone="retry" :title="i18n.t('homeMistakes', mistakes.count)" :detail="mistakes.place.title"
              :disabled="start.busy.value" @choose="start.start(retry[mistakes.place.kind](mistakes))" /></li>
            <li v-for="exam in read.waiting.exams" :key="exam.id"><WaitingRow tone="exam" :title="exam.title" :detail="`${i18n.t('catalogQuestionCount', exam.questionCount)} · ${minutes(exam.minutes)}`" :to="{ name: 'exams' }" /></li>
          </RowList>
        </PageSection>
        <WeekPanel v-if="studied" class="max-w-md" :week="read.week" />
      </div>

      <PageSection v-if="read.given.length" :title="i18n.t('homeGiven')">
        <CourseCards v-slot="{ course }" :courses="read.given"><p v-if="course.group" class="text-sm text-muted-foreground">{{ i18n.t('homeGivenBy', { group: course.group }) }}</p></CourseCards>
      </PageSection>

      <PageSection v-if="read.courses.length" :title="i18n.t('homeCourses')">
        <template v-if="read.total > read.given.length + read.courses.length" #actions>
          <Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'explore', query: { home: '1' } }">{{ i18n.t('homeAllCourses', read.total) }}</RouterLink></Button>
        </template>
        <CourseCards :courses="read.courses" own />
      </PageSection>

      <section v-if="!read.total" class="grid justify-items-start gap-3 py-4">
        <h2 class="text-2xl font-semibold">{{ i18n.t('homeWelcome', { name: current?.member.name ?? '' }) }}</h2>
        <p class="max-w-prose text-muted-foreground">{{ i18n.t(read.subjects.length ? 'homeChoose' : 'homeEmpty') }}</p>
      </section>
      <PageSection v-if="read.subjects.length" :title="i18n.t(read.total ? 'homeFind' : 'exploreCourses')">
        <div class="flex flex-wrap gap-2">
          <Button v-for="{ subject, courses } in read.subjects.filter(({ subject }) => subject)" :key="subject!.id" variant="outline" class="pointer-coarse:h-11" as-child>
            <RouterLink :to="{ name: 'explore', query: { subject: subject!.id } }"><bdi>{{ subject!.name }}</bdi><span class="text-muted-foreground tabular-nums">{{ i18n.n(courses) }}</span></RouterLink>
          </Button>
          <Button :variant="read.total ? 'outline' : 'default'" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'explore' }">{{ i18n.t('homeExplore') }}</RouterLink></Button>
        </div>
      </PageSection>
    </ReadState>
  </PageFrame>
</template>
