<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { ArrowRight } from '@lucide/vue'
import { minuteMs, type AttemptStart, type LearnerHome } from '@testready/shared'
import { useAttemptStart } from '@/app/attempts'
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
import LearningRow from '../LearningRow.vue'
import LectureBoard from '../LectureBoard.vue'
import { studyApi } from '../studyApi'
import WaitingRow from './WaitingRow.vue'
import WeekPanel from './WeekPanel.vue'

/** Where a member goes on: the board they stopped at, what else waits for them, their week, and their learnings. */
const i18n = useI18nStore()
const { may, current } = useOrganization()
const home = shallowRef<LearnerHome>()
const { message, run } = useRequestTask()
const start = useAttemptStart()

const load = () => run(async signal => {
  const read = await studyApi.home(new Date().setHours(0, 0, 0, 0), signal)
  if (!signal.aborted) home.value = read
}, 'requestLoadFailed')
onMounted(load)

const resume = computed(() => home.value?.resume)
const learnings = computed(() => home.value?.learnings.items ?? [])
/** Nothing has been given to this person yet. */
const empty = computed(() => home.value && !resume.value && !learnings.value.length && !waiting.value)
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
        <LectureBoard v-if="resume.picture" class="rounded-none lg:order-last" :picture="resume.picture" />
        <div class="grid justify-items-start gap-3 p-6 sm:p-8" :class="resume.picture && 'max-lg:border-t max-lg:border-board-line'">
          <p class="text-sm text-board-muted"><ContentName>{{ resume.learning.title }}</ContentName></p>
          <h2 id="home-resume" class="text-2xl leading-tight font-semibold tracking-tight wrap-anywhere sm:text-3xl"><ContentName>{{ resume.lecture.title }}</ContentName></h2>
          <p class="text-board-muted tabular-nums">{{ resume.step ? i18n.t('homeStep', { step: resume.step, steps: resume.steps }) : i18n.t('homeNext') }}</p>
          <ProgressBar v-if="resume.step" class="bg-board-line **:data-[slot=progress-indicator]:bg-board-accent" :value="resume.step" :max="resume.steps" :label="i18n.t('learningProgress')" />
          <div class="mt-2 flex flex-wrap gap-3">
            <Button size="lg" class="bg-board-accent text-board hover:bg-board-accent/90" as-child>
              <RouterLink :to="{ name: 'lecture', params: { learningId: resume.learning.id, lectureId: resume.lecture.id } }">{{ i18n.t(resume.step ? 'homeContinue' : 'homeBegin') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
            </Button>
            <Button size="lg" variant="outline" class="border-board-line bg-transparent text-board-foreground hover:bg-board-panel hover:text-board-foreground" as-child>
              <RouterLink :to="{ name: 'learning', params: { learningId: resume.learning.id } }">{{ i18n.t('homeAllLectures') }}</RouterLink>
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

      <PageSection v-if="learnings.length" :title="i18n.t('learningYours')">
        <template v-if="read.learnings.nextCursor" #actions><Button variant="outline" size="sm" as-child><RouterLink :to="{ name: 'learnings' }">{{ i18n.t('savedMore') }}</RouterLink></Button></template>
        <RowList><li v-for="learning in learnings" :key="learning.id"><LearningRow :learning="learning" /></li></RowList>
      </PageSection>

      <section v-if="empty" class="grid justify-items-start gap-3 py-8">
        <h2 class="text-2xl font-semibold">{{ i18n.t('homeWelcome', { name: current?.member.name ?? '' }) }}</h2>
        <p class="max-w-prose text-muted-foreground">{{ i18n.t('homeEmpty') }}</p>
        <Button v-if="may('practice.view')" variant="outline" as-child><RouterLink :to="{ name: 'practice' }">{{ i18n.t('savedPracticeTitle') }}</RouterLink></Button>
      </section>
    </ReadState>
  </PageFrame>
</template>
