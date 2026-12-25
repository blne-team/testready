<script setup lang="ts">
import { watch } from 'vue'
import { learningLimits, type SetRelease } from '@testready/shared'
import { useOrganizationQuery } from '@/app/queries'
import ReadState from '@/app/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Checkbox } from '@/ui/components/checkbox'
import { FieldDescription, FieldLegend, FieldSet } from '@/ui/components/field'
import { authoring } from './api'

/** The questions of a published practice set, of which a lecture asks those chosen. */
const props = defineProps<{ learningId: string; set: SetRelease; readonly?: boolean }>()
const chosen = defineModel<string[]>({ required: true })
const i18n = useI18nStore()
const { setId, version } = props.set
const { value: questions, message, busy, retry } = useOrganizationQuery(['teach', 'questions', props.learningId, setId, String(version)], signal => authoring.questions(props.learningId, { setId, version }, signal), 'lectureQuestionsLoadError')
// A newer version may no longer hold a question chosen from the one before it, and saving it would be refused.
watch(questions, there => {
  const kept = there && chosen.value.filter(id => there.some(question => question.id === id))
  if (kept && kept.length < chosen.value.length) chosen.value = kept
}, { immediate: true })
const choose = (id: string, on: boolean) => { chosen.value = on ? [...chosen.value, id] : chosen.value.filter(entry => entry !== id) }
</script>

<template>
  <ReadState v-slot="{ value }" :value="questions" :message="message" :busy="busy" @retry="retry">
    <p v-if="!value.length" class="text-sm text-muted-foreground">{{ i18n.t('lectureNoBankQuestions') }}</p>
    <FieldSet v-else class="min-w-0">
      <FieldLegend variant="label">{{ i18n.t('checkpointChosen', { n: i18n.n(chosen.length), total: i18n.n(value.length) }) }}</FieldLegend>
      <FieldDescription>{{ i18n.t('lectureQuestionHelp') }}</FieldDescription>
      <ul class="max-h-96 divide-y overflow-y-auto rounded-lg border">
        <li v-for="question in value" :key="question.id">
          <label class="flex min-h-11 items-start gap-3 p-3 text-sm has-disabled:opacity-60">
            <Checkbox class="mt-0.5" :model-value="chosen.includes(question.id)" :disabled="readonly || (!chosen.includes(question.id) && chosen.length >= learningLimits.questions)" @update:model-value="on => choose(question.id, on === true)" />
            <MarkdownText class="min-w-0" :text="question.prompt" v-bind="i18n.content" />
          </label>
        </li>
      </ul>
    </FieldSet>
  </ReadState>
</template>
