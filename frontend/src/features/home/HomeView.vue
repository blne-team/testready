<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { minuteMs, type AttemptStart, type LearnerHome } from '@testready/shared'
import { useAttemptStart } from '@/app/attempts'
import LearningRow from '@/app/LearningRow.vue'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { homeApi } from './api'
import WaitingCard from './WaitingCard.vue'
import ContentName from '@/ui/ContentName.vue'

/** Where a member goes on: the lecture they stopped in, what else waits for them, and their learnings. */
const i18n = useI18nStore()
const { may, current } = useOrganization()
const home = shallowRef<LearnerHome>()
const { message, run } = useRequestTask()
const start = useAttemptStart()

const load = () => run(async signal => {
  const read = await homeApi.read(signal)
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
const minutes = (value: number) => i18n.t('examStartMinutes', value)

type Mistakes = LearnerHome['waiting']['mistakes'][number]
const retry = { learning: ({ place }: Mistakes) => ({ kind: 'mistakes', learningId: place.id }), set: ({ place }: Mistakes) => ({ kind: 'set', setId: place.id, mode: 'mistakes' }) } satisfies { [Kind in Mistakes['place']['kind']]: (mistakes: Mistakes) => AttemptStart }
</script>

<template>
  <div class="grid gap-9">
    <h1 class="sr-only">{{ i18n.t('navHome') }}</h1>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="!home" />
    <template v-else>
      <!-- The board's own colours: this is the way back to it. -->
      <section v-if="resume" class="grid gap-3 rounded-2xl bg-board p-6 text-board-foreground sm:p-9" aria-labelledby="home-resume">
        <p class="text-board-muted"><ContentName>{{ resume.learning.title }}</ContentName></p>
        <h2 id="home-resume" class="text-3xl leading-tight font-semibold tracking-tight wrap-anywhere sm:text-4xl"><ContentName>{{ resume.lecture.title }}</ContentName></h2>
        <p class="text-board-muted tabular-nums">{{ resume.step ? i18n.t('homeStep', { step: resume.step, steps: resume.steps }) : i18n.t('homeNext') }}</p>
        <div class="mt-2 flex flex-wrap gap-3">
          <Button size="lg" class="bg-board-accent text-board hover:bg-board-accent/90" as-child>
            <RouterLink :to="{ name: 'lecture', params: { learningId: resume.learning.id, lectureId: resume.lecture.id } }">{{ i18n.t(resume.step ? 'homeContinue' : 'homeBegin') }}</RouterLink>
          </Button>
          <Button size="lg" variant="outline" class="border-board-line bg-transparent text-board-foreground hover:bg-board-panel hover:text-board-foreground" as-child>
            <RouterLink :to="{ name: 'learning', params: { learningId: resume.learning.id } }">{{ i18n.t('homeAllLectures') }}</RouterLink>
          </Button>
        </div>
      </section>

      <section v-if="waiting" class="grid gap-3" aria-labelledby="home-waiting">
        <h2 id="home-waiting" class="text-lg font-semibold">{{ i18n.t('homeWaiting') }}</h2>
        <WorkspaceNotice v-if="start.message.value" tone="error" :text="i18n.t(start.message.value)" />
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <WaitingCard v-if="home.waiting.exam" tone="urgent" :title="home.waiting.exam.title" :detail="i18n.t('homeExamRunning', { time: minutes(Math.ceil(home.waiting.exam.remainingMs / minuteMs)) })"
            :to="{ name: 'attempt', params: { attemptId: home.waiting.exam.attemptId } }" />
          <WaitingCard v-for="mistakes in home.waiting.mistakes" :key="mistakes.place.id" tone="retry" :title="i18n.t('homeMistakes', mistakes.count)" :detail="mistakes.place.title"
            :disabled="start.busy.value" @choose="start.start(retry[mistakes.place.kind](mistakes))" />
          <WaitingCard v-for="exam in home.waiting.exams" :key="exam.id" tone="exam" :title="exam.title" :detail="`${i18n.t('catalogQuestionCount', exam.questionCount)} · ${minutes(exam.minutes)}`" :to="{ name: 'exams' }" />
        </div>
      </section>

      <section v-if="learnings.length" class="grid gap-3" aria-labelledby="home-learnings">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="home-learnings" class="text-lg font-semibold">{{ i18n.t('learningYours') }}</h2>
          <Button v-if="home.learnings.nextCursor" variant="outline" size="sm" as-child><RouterLink :to="{ name: 'learnings' }">{{ i18n.t('savedMore') }}</RouterLink></Button>
        </div>
        <ul class="divide-y rounded-xl border"><li v-for="learning in learnings" :key="learning.id"><LearningRow :learning="learning" /></li></ul>
      </section>

      <section v-if="empty" class="grid justify-items-start gap-3 py-8">
        <h2 class="text-2xl font-semibold">{{ i18n.t('homeWelcome', { name: current?.member.name ?? '' }) }}</h2>
        <p class="max-w-prose text-muted-foreground">{{ i18n.t('homeEmpty') }}</p>
        <Button v-if="may('practice.view')" variant="outline" as-child><RouterLink :to="{ name: 'practice' }">{{ i18n.t('savedPracticeTitle') }}</RouterLink></Button>
      </section>
    </template>
  </div>
</template>
