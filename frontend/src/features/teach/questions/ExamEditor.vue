<script setup lang="ts">
import { computed, nextTick, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, X } from '@lucide/vue'
import { examDefaults, examLimits, newId, type ExamDraft, type ExamInput, type PracticeSetSummary } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useKept, useRead } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import StateBadge from '@/app/content/StateBadge.vue'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { useAssistantPlace } from '@/assistant/place'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ListRow from '@/ui/lists/ListRow.vue'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import PageFrame from '@/ui/page/PageFrame.vue'
import PageSection from '@/ui/page/PageSection.vue'
import RowList from '@/ui/lists/RowList.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { questionsApi } from './api'
import RecordActions from '../records/RecordActions.vue'
import RecordStanding from '../records/RecordStanding.vue'
import { useCourseTrail } from '../courses/useCourseTrail'
import { useActs } from '../records/useRecord'

/** An exam's draft, or a new exam of a course: its time and pass mark, and how many questions it asks from which of the course's practice sets. */
const props = defineProps<{ exam?: ExamDraft; courseId: string; read: Pick<ReturnType<typeof useRead>, 'message' | 'busy' | 'retry'> }>()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const examId = props.exam?.id ?? newId()
const locked = computed(() => !!props.exam && !props.exam.can.includes('content.write'))
const { trail } = useCourseTrail(props.courseId, 'exams')
const sets = useRead(() => questionsApi.sets(props.courseId))
const kept = useKept()
const keep = (now: { exam: ExamDraft }) => kept.put(questionsApi.exam(examId), now)
useAssistantPlace(() => ({ place: { kind: 'preparing', what: 'exam', id: props.exam?.id ?? null }, label: props.exam?.title }))

let revision = props.exam?.revision ?? null
watch(() => props.exam?.revision, now => { revision = now ?? null }, { flush: 'sync' })
const contentOf = ({ title, minutes, passPercent, sections }: ExamInput): ExamInput => ({ title, minutes, passPercent, sections })
const part = useEditedPart(() => contentOf(props.exam ?? { title: '', ...examDefaults, sections: [] }), {
  save: (content, _saved, signal) => questionsApi.saveExam(examId, { ...content, title: content.title.trim(), collectionId: props.courseId, revision }, signal),
  part: ({ exam }) => contentOf(exam),
  current(refusal) {
    const now = refusal.details.current as ExamDraft | null | undefined
    if (!now) return null
    keep({ exam: now })
    revision = now.revision
    return contentOf(now)
  },
  async onSaved(_content, answer) {
    keep(answer)
    if (props.exam) return
    // The form lets go of the draft first, so that nobody is asked whether to leave it.
    await nextTick()
    await router.replace({ name: 'teach-exam', params: { examId } })
  },
})
const { draft, dirty, busy } = part
const disabled = computed(() => busy.value || locked.value)

const setOf = computed(() => new Map(sets.value.value?.map(set => [set.id, set])))
const free = computed(() => sets.value.value?.filter(set => set.questionCount && !draft.value.sections.some(({ setId }) => setId === set.id)) ?? [])
const drawn = computed(() => draft.value.sections.reduce((sum, { count }) => sum + (Number.isInteger(count) ? count : 0), 0))
/** What one attempt asks from a section: a set with fewer questions than it draws gives all it has. */
const askedFrom = ({ setId, count }: ExamInput['sections'][number]) => Math.min(count, setOf.value.get(setId)?.questionCount ?? count)
const asked = computed(() => draft.value.sections.reduce((sum, section) => sum + askedFrom(section), 0))
const countRange = { min: 1, max: examLimits.questions }
const ranges = { minutes: { min: 1, max: examLimits.minutes }, passPercent: { min: 1, max: examLimits.passPercent } }
const untitled = computed(() => !draft.value.title.trim())
const drawable = computed(() => draft.value.sections.length > 0 && draft.value.sections.every(({ count }) => inRange(count, countRange)) && drawn.value <= examLimits.questions)
const valid = computed(() => !untitled.value && drawable.value && inRange(draft.value.minutes, ranges.minutes) && inRange(draft.value.passPercent, ranges.passPercent))
const share = (section: ExamInput['sections'][number]) => i18n.n(askedFrom(section) / asked.value, { style: 'percent', maximumFractionDigits: 0 })

function add(set: PracticeSetSummary) {
  draft.value.sections.push({ setId: set.id, count: Math.max(1, Math.min(set.questionCount, examLimits.questions - drawn.value)) })
}
async function reveal(event: Event) {
  if (valid.value) return
  const form = event.currentTarget as HTMLElement
  await nextTick()
  form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}

const doing = useActs(props.read.retry)
watch(() => props.exam?.revision, () => { doing.problems.value = [] })
const acts = computed(() => ({
  publish: {
    label: i18n.t('examPublish'), effect: i18n.t('examPublishEffect'), said: 'examPublished' as const,
    run: async (signal: AbortSignal) => keep(await questionsApi.publishExam(examId, props.exam!.revision, signal)),
  },
  withdraw: {
    label: i18n.t('learningWithdraw'), effect: i18n.t('examWithdrawConfirm'), said: 'examWithdrawn' as const,
    run: async (signal: AbortSignal) => keep(await questionsApi.withdrawExam(examId, signal)),
  },
  remove: {
    label: i18n.t('examDelete'), effect: i18n.t('teachDeleteUnseen'), said: 'examDeleted' as const,
    async run(signal: AbortSignal) {
      await questionsApi.removeExam(examId, signal)
      part.discard()
      await nextTick()
      await router.replace({ name: 'teach-course', params: { courseId: props.courseId, tab: 'exams' } })
      await kept.drop(questionsApi.exam(examId))
      void kept.renew()
    },
  },
}))
</script>

<template>
  <PageFrame width="reading" :title="exam?.title ?? i18n.t('teachNewExam')" :content="!!exam" :description="exam ? undefined : i18n.t('examNewIntro')" :trail="trail">
    <template v-if="exam" #actions><RecordActions :record="exam" :acts="acts" :doing="doing" :dirty="dirty" ready /></template>
    <template v-if="exam" #below><RecordStanding :record="exam" :dirty="dirty" :doing="doing" :read="read" /></template>
    <DraftForm v-slot="{ submitted }" :part="part" :valid="valid" :locked="locked" :fresh="!exam" @submit="reveal">
      <FieldGroup class="gap-0 divide-y [&>[data-slot=field]]:py-4">
        <Field class="pt-0!" :data-invalid="(submitted && untitled) || undefined">
          <FieldLabel :for="`${id}-title`">{{ i18n.t('examTitleLabel') }}</FieldLabel>
          <Input :id="`${id}-title`" v-model="draft.title" v-bind="i18n.content" class="pointer-coarse:h-11" autocomplete="off" :maxlength="examLimits.title" :disabled="disabled"
            :aria-invalid="submitted && untitled" :aria-describedby="submitted && untitled ? `${id}-title-error` : undefined" />
          <FieldError v-if="submitted && untitled" :id="`${id}-title-error`">{{ i18n.t('examTitleRequired') }}</FieldError>
        </Field>
        <NumberField v-model="draft.minutes" :label="i18n.t('examMinutesLabel')" :hint="i18n.t('examMinutesHint')" :range="ranges.minutes" :disabled="disabled" :submitted="submitted" />
        <NumberField v-model="draft.passPercent" :label="i18n.t('examPassPercentLabel')" :hint="i18n.t('examPassPercentHint')" :range="ranges.passPercent" :disabled="disabled" :submitted="submitted" />
      </FieldGroup>

      <PageSection :title="i18n.t('examSections')">
        <template v-if="!locked && free.length" #actions>
          <DropdownMenu>
            <DropdownMenuTrigger as-child><Button type="button" variant="outline" class="pointer-coarse:h-11" :disabled="disabled || drawn >= examLimits.questions"><Plus aria-hidden="true" />{{ i18n.t('examAddSection') }}</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="max-w-[min(24rem,calc(100vw-2rem))]">
              <DropdownMenuItem v-for="set in free" :key="set.id" class="pointer-coarse:min-h-11" @select="add(set)">
                <span class="min-w-0 flex-1 wrap-anywhere"><ContentName>{{ set.title }}</ContentName></span>
                <Badge v-if="set.examOnly" variant="secondary">{{ i18n.t('practiceSetExamOnly') }}</Badge>
                <span class="tabular-nums text-muted-foreground">{{ i18n.t('catalogQuestionCount', set.questionCount) }}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </template>
        <ReadState :value="sets.value.value" :message="sets.message.value" :busy="sets.busy.value" @retry="sets.retry()">
          <FieldDescription v-if="draft.sections.length">{{ i18n.t('examSectionsHint') }}</FieldDescription>
          <RowList v-if="draft.sections.length">
            <li v-for="(section, index) in draft.sections" :key="section.setId">
              <ListRow>
                <RouterLink v-if="setOf.has(section.setId)" class="underline-offset-4 hover:underline" :to="{ name: 'teach-set', params: { setId: section.setId } }"><ContentName>{{ setOf.get(section.setId)!.title }}</ContentName></RouterLink>
                <template v-else>{{ i18n.t('examSetUnavailable') }}</template>
                <template #detail>
                  <span v-if="setOf.has(section.setId)" class="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                    <StateBadge v-if="setOf.get(section.setId)!.state === 'draft'" state="draft" />
                    {{ i18n.t('examSetCapacity', { n: i18n.n(setOf.get(section.setId)!.questionCount) }) }}
                    <span v-if="drawable && asked && draft.sections.length > 1">{{ i18n.t('examSectionShare', { share: share(section) }) }}</span>
                  </span>
                  <span v-if="section.count > (setOf.get(section.setId)?.questionCount ?? section.count)" class="block" role="status">{{ i18n.t('examSetAllAsked') }}</span>
                </template>
                <template #end>
                  <div class="flex items-center gap-2">
                    <Field class="w-auto" orientation="horizontal">
                      <FieldLabel :for="`${id}-${section.setId}`" class="font-normal text-muted-foreground">{{ i18n.t('examDrawCount') }}</FieldLabel>
                      <Input :id="`${id}-${section.setId}`" :model-value="section.count" type="number" step="1" :min="countRange.min" :max="countRange.max" class="w-24 tabular-nums pointer-coarse:h-11" :disabled="disabled"
                        :aria-invalid="submitted && !inRange(section.count, countRange)" :aria-describedby="submitted && !drawable ? `${id}-sections-error` : undefined" @update:model-value="text => { section.count = text === '' ? Number.NaN : Number(text) }" />
                    </Field>
                    <Button v-if="!locked" type="button" variant="ghost" size="icon" class="pointer-coarse:size-11" :disabled="disabled" :aria-label="i18n.t('examRemoveSection', { n: index + 1 })" @click="draft.sections.splice(index, 1)"><X aria-hidden="true" /></Button>
                  </div>
                </template>
              </ListRow>
            </li>
          </RowList>
          <Empty v-else class="border">
            <EmptyHeader>
              <EmptyMedia variant="icon"><domain.practiceSet aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{{ i18n.t('examSectionsNone') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t(free.length ? 'examSectionsHint' : 'examNeedsSets') }}</EmptyDescription>
            </EmptyHeader>
            <Button v-if="!free.length" variant="outline" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'teach-course', params: { courseId, tab: 'questions' } }">{{ i18n.t('teachQuestions') }}</RouterLink></Button>
          </Empty>
          <p v-if="valid" class="rounded-lg bg-muted px-4 py-3 text-sm tabular-nums" role="status">
            {{ i18n.t('examAttemptAsks', { questions: i18n.t('catalogQuestionCount', asked), time: i18n.t('examStartMinutes', draft.minutes), right: i18n.n(Math.ceil(asked * draft.passPercent / 100)) }) }}
          </p>
          <WorkspaceNotice v-if="submitted && !drawable" :id="`${id}-sections-error`" tone="error"
            :text="draft.sections.length ? i18n.t('examSectionsTotal', { n: i18n.n(drawn), max: i18n.n(examLimits.questions) }) : i18n.t('examSectionsNeeded')" />
        </ReadState>
      </PageSection>
    </DraftForm>
  </PageFrame>
</template>
