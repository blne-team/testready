<script setup lang="ts">
import { ref, shallowRef, useId } from 'vue'
import { Sparkles } from '@lucide/vue'
import { tutorLimits, type TutorTrialRequest } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { tryTutor } from './conversations'

/**
 * The one staff trial of the tutor: a sample question the tutor answers as it answers learners, with `draft` (a skill, a
 * learning's guide or the site's system prompt) in place of what learners get, on the staff member's own model. Nothing
 * is saved. A null draft has nothing to try yet.
 */
const props = defineProps<{ draft: Omit<TutorTrialRequest, 'question' | 'locale'> | null; hint?: string }>()
const i18n = useI18nStore()
const id = useId()
const question = ref('')
const tried = ref(false)
const answer = shallowRef<string>()
const { busy, message, run } = useRequestTask()

function tryIt() {
  tried.value = true
  const { draft } = props
  if (!draft || !question.value.trim()) return
  answer.value = undefined
  void run(async signal => {
    const result = await tryTutor({ ...draft, question: question.value.trim(), locale: i18n.locale }, signal)
    if (!signal.aborted) answer.value = result.explanation
  }, 'tutorTrialError')
}
</script>

<template>
  <form class="grid gap-3" :aria-busy="busy" novalidate @submit.prevent="tryIt">
    <Field :data-invalid="(tried && !question.trim()) || undefined">
      <FieldLabel :for="`${id}-question`">{{ i18n.t('tutorTrialQuestion') }}</FieldLabel>
      <Textarea :id="`${id}-question`" v-model="question" rows="2" :maxlength="tutorLimits.questionChars"
        :aria-invalid="tried && !question.trim()" :aria-describedby="hint ? `${id}-hint` : undefined" />
      <FieldDescription v-if="hint" :id="`${id}-hint`">{{ hint }}</FieldDescription>
      <FieldError v-if="tried && !question.trim()">{{ i18n.t('contentFieldRequired') }}</FieldError>
    </Field>
    <div>
      <Button type="submit" variant="outline" :disabled="busy || !draft">
        <Sparkles aria-hidden="true" />{{ i18n.t('tutorTrialTry') }}
      </Button>
    </div>
    <LoadingState v-if="busy" :label="i18n.t('tutorTrialTrying')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <section v-if="answer" class="rounded-lg border bg-muted/40 p-3" aria-live="polite" :aria-label="i18n.t('tutorTrialAnswer')">
      <h3 class="mb-2 text-sm font-medium">{{ i18n.t('tutorTrialAnswer') }}</h3>
      <MarkdownText :text="answer" :lang="i18n.locale" tutor />
    </section>
  </form>
</template>
