<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MessageCircleQuestion, X } from '@lucide/vue'
import { practiceAnswerLimit, QuestionType, type LectureQuiz, type QuizResult } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { learning } from './api'

const props = defineProps<{ learningId: string; lectureId: string; quiz: LectureQuiz; gated: boolean; canAsk: boolean; tutorBusy: boolean }>()
const emit = defineEmits<{ close: []; advance: []; discuss: []; reload: []; graded: [result: QuizResult] }>()
const i18n = useI18nStore()
const answer = ref<string | null>(null)
const retrying = ref(false)
const heading = ref<HTMLElement>()
onMounted(() => heading.value?.focus({ preventScroll: true }))
const { busy, message, failure, run } = useRequestTask()
const notice = computed(() => failure.value?.status === 403
  ? failure.value.code === 'not_allowed' ? 'lectureQuizDenied' : 'learningDenied'
  : message.value ?? (locked.value ? 'lectureQuizDenied' : null))
const result = computed(() => retrying.value ? null : props.quiz.result)
const locked = computed(() => props.quiz.question.type === QuestionType.ShortAnswer && !props.canAsk)
const question = computed(() => ({ ...props.quiz.question, answer: result.value?.answer ?? '', analysis: result.value?.analysis ?? '' }))

function submit(selected: string) {
  if (!selected.trim() || locked.value) return
  void run(async signal => {
    const { result } = await learning.answerQuiz(props.learningId, props.lectureId, props.quiz.itemId, selected, signal)
    if (!signal.aborted) {
      retrying.value = false
      emit('graded', result)
      heading.value?.focus()
    }
  }, undefined, 'lectureQuizError')
}
</script>

<template>
  <section :aria-label="i18n.t('lectureQuiz')" class="grid min-w-0 content-start gap-2 p-3"
    @keydown.esc.stop="!busy && emit('close')">
    <header class="flex items-center justify-between gap-2">
      <h2 ref="heading" tabindex="-1" class="font-semibold outline-none">{{ i18n.t('lectureQuiz') }}</h2>
      <Button variant="ghost" size="icon-sm" :disabled="busy" :aria-label="i18n.t('lectureQuizClose')" @click="emit('close')"><X aria-hidden="true" /></Button>
    </header>
    <div class="grid content-start gap-2 min-w-0 px-1 pb-1">
      <QuestionCard class="gap-3 rounded-none border-0 bg-transparent py-0 shadow-none [&>[data-slot=card-content]]:px-0 [&>[data-slot=card-header]]:px-0" :question="question" :user-answer="result?.selected ?? answer" :is-correct="result?.correct ?? null" :submitted="!!result"
        :locked="busy || locked" :ai-feedback="result?.aiFeedback" :answer-max-length="practiceAnswerLimit" show-reference
        @select="answer = $event" @submit="submit" />
      <p v-if="busy" class="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner />{{ i18n.t('lectureQuizGrading') }}</p>
      <WorkspaceNotice v-if="notice" tone="error" :text="i18n.t(notice)">
        <Button v-if="failure?.code === 'lecture_changed' || failure?.status === 404" variant="outline" size="sm" @click="message = null; failure = null; emit('reload')">{{ i18n.t('lectureReload') }}</Button>
      </WorkspaceNotice>
    </div>
    <footer class="flex flex-wrap gap-2">
      <Button v-if="result && canAsk" size="sm" :disabled="tutorBusy" @click="emit('discuss')">
        <MessageCircleQuestion aria-hidden="true" />{{ i18n.t('lectureQuizDiscuss') }}
      </Button>
      <Button v-if="result && !locked && failure?.code !== 'ai_unavailable'" variant="outline" size="sm" @click="retrying = true; answer = null">{{ i18n.t('lectureQuizRetry') }}</Button>
      <Button v-if="gated" class="ms-auto" :variant="result ? 'secondary' : 'ghost'" size="sm" :disabled="busy" @click="emit('advance')">
        {{ i18n.t(result ? 'lectureContinue' : 'lectureQuizSkip') }}
      </Button>
    </footer>
  </section>
</template>
