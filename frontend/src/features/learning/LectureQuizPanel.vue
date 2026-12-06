<script setup lang="ts">
import { computed, ref } from 'vue'
import { MessageCircleQuestion } from '@lucide/vue'
import { practiceAnswerLimit, QuestionType, type LectureQuiz, type QuizResult } from '@testready/shared'
import { catalogImageUrl } from '@/app/catalogImages'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { questionSpeech } from '@/ui/question/questionSpeech'
import ReadAloud from '@/tutor/ReadAloud.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { learning } from './api'

const props = defineProps<{ learningId: string; lectureId: string; quiz: LectureQuiz; gated: boolean; canAsk: boolean; tutorBusy: boolean }>()
const emit = defineEmits<{ advance: []; discuss: []; reload: []; graded: [result: QuizResult] }>()
const i18n = useI18nStore()
const answer = ref<string | null>(null)
const retrying = ref(false)
const heading = ref<HTMLElement>()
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
    const { result } = await learning.answerQuiz(props.learningId, props.lectureId, props.quiz.slideId, selected, signal)
    if (!signal.aborted) {
      retrying.value = false
      emit('graded', result)
      heading.value?.focus()
    }
  }, 'lectureQuizError')
}
</script>

<template>
  <section :aria-label="i18n.t('lectureQuiz')" class="lecture-quiz-panel grid min-w-0 content-start gap-2">
    <div ref="heading" tabindex="-1" class="outline-none" />
    <div class="grid content-start gap-2 min-w-0 px-1 pb-1">
      <QuestionCard slide :question="question" :user-answer="result?.selected ?? answer" :is-correct="result?.correct ?? null" :submitted="!!result"
        :locked="busy || locked" :ai-feedback="result?.aiFeedback" :answer-max-length="practiceAnswerLimit" show-reference
        :image-src="question.image && catalogImageUrl(question.image.id)" @select="answer = $event" @submit="submit">
        <template #actions>
          <ReadAloud compact :locale="i18n.contentLocale"
            :text="questionSpeech(question, { A: i18n.t('workspaceTrue'), B: i18n.t('workspaceFalse') })" />
        </template>
      </QuestionCard>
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
      <Button v-if="gated && result" class="ms-auto" variant="secondary" size="sm" :disabled="busy" @click="emit('advance')">
        {{ i18n.t('lectureContinue') }}
      </Button>
    </footer>
  </section>
</template>

<style scoped>
/* On a slide page the quiz takes the slide's type scale (the question card follows it too), with roomy targets. */
@container slide-page (width >= 600px) {
  .lecture-quiz-panel { font-size: 1em; gap: .5em; }
  .lecture-quiz-panel :is(footer, [role='status'], [role='alert']) button {
    font-size: .6em; block-size: 2.4em; padding-inline: 1.1em; border-radius: .6em;
  }
  .lecture-quiz-panel footer button :deep(svg) { inline-size: 1.1em; block-size: 1.1em; }
  .lecture-quiz-panel > div > p { font-size: .6em; }
}
</style>
