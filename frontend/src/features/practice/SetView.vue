<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId } from 'vue'
import { ArrowRight, ListOrdered, RotateCcw, Shuffle } from '@lucide/vue'
import { practiceDrawSizes, type LearnerSet, type PracticeMode } from '@testready/shared'
import { useAttemptStart } from '@/app/attempts'
import { useRequestTask } from '@/app/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import PaidBadge from '@/ui/PaidBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import { practiceApi } from './api'
import ContentName from '@/ui/ContentName.vue'

/** A practice set before it is practised: go on with what was left, or choose how to begin. */
const props = defineProps<{ setId: string }>()
const i18n = useI18nStore()
const id = useId()
const set = shallowRef<LearnerSet>()
const { message, run } = useRequestTask()
const start = useAttemptStart()
const mode = ref<PracticeMode>('sequential')
/** How many questions a random draw asks; `all` for the whole set. */
const draw = ref('all')
const sizes = computed(() => practiceDrawSizes.filter(size => size < (set.value?.questionCount ?? 0)))

const load = () => run(async signal => {
  const { set: found } = await practiceApi.set(props.setId, signal)
  if (signal.aborted) return
  set.value = found
  mode.value = found.mistakeCount ? 'mistakes' : 'sequential'
  draw.value = String(sizes.value[0] ?? 'all')
}, 'savedSetUnavailable')
onMounted(load)

const modes = computed(() => set.value ? [
  { value: 'sequential', icon: ListOrdered, label: 'practiceModeSequential', detail: i18n.t('practiceModeSequentialDetail', set.value.questionCount), offered: true },
  { value: 'random', icon: Shuffle, label: 'practiceModeRandom', detail: i18n.t('practiceModeRandomDetail'), offered: true },
  {
    value: 'mistakes', icon: RotateCcw, label: 'practiceModeMistakes', offered: set.value.mistakeCount > 0,
    detail: set.value.mistakeCount ? i18n.t('practiceModeMistakesDetail', { n: set.value.mistakeCount }) : i18n.t('practiceModeMistakesNone'),
  },
] satisfies { value: PracticeMode; icon: unknown; label: TextKey; detail: string; offered: boolean }[] : [])

function begin() {
  void start.start({ kind: 'set', setId: props.setId, mode: mode.value, ...mode.value === 'random' && draw.value !== 'all' && { count: Number(draw.value) } })
}
</script>

<template>
  <div class="mx-auto grid max-w-2xl gap-6">
    <BackLink :to="{ name: 'practice' }" :label="i18n.t('savedPracticeTitle')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="!set" />
    <template v-else>
      <PageHeader :title="set.title" :description="`${set.collection.title} · ${i18n.t('catalogQuestionCount', set.questionCount)}`" />
      <section v-if="set.paid" class="grid justify-items-start gap-2 rounded-xl border p-5">
        <PaidBadge />
        <p>{{ i18n.t('paidContentBody') }}</p>
        <p v-if="set.paid.note" class="whitespace-pre-line wrap-anywhere"><ContentName>{{ set.paid.note }}</ContentName></p>
      </section>
      <WorkspaceNotice v-else-if="!set.can.practise" :text="i18n.t('practiceViewOnly')" />
      <template v-else>
        <section v-if="set.running" class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-secondary p-5 text-secondary-foreground">
          <p class="tabular-nums">{{ i18n.t('practiceUnfinished') }} {{ i18n.t('savedAnswered', { answered: set.running.answered, total: set.running.questionCount }) }}</p>
          <Button as-child><RouterLink :to="{ name: 'attempt', params: { attemptId: set.running.id } }">{{ i18n.t('lectureContinue') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink></Button>
        </section>
        <form class="grid gap-4" @submit.prevent="begin">
          <fieldset class="grid gap-3" :disabled="start.busy.value">
            <legend class="mb-3 text-lg font-semibold">{{ i18n.t('practiceModeLegend') }}</legend>
            <RadioGroup v-model="mode" class="gap-2">
              <label v-for="option in modes" :key="option.value"
                class="flex cursor-pointer items-start gap-3 rounded-xl border p-4 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5 has-disabled:cursor-not-allowed has-disabled:border-dashed">
                <RadioGroupItem class="mt-1" :value="option.value" :disabled="!option.offered" />
                <component :is="option.icon" class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="grid min-w-0 gap-1"><span class="font-medium">{{ i18n.t(option.label) }}</span><span class="text-sm text-muted-foreground">{{ option.detail }}</span></span>
              </label>
            </RadioGroup>
            <div v-if="mode === 'random' && sizes.length" class="flex flex-wrap items-center gap-2 text-sm">
              <label :for="`${id}-draw`">{{ i18n.t('practiceDrawLabel') }}</label>
              <NativeSelect :id="`${id}-draw`" v-model="draw" class="w-auto">
                <NativeSelectOption v-for="size in sizes" :key="size" :value="String(size)">{{ i18n.t('catalogQuestionCount', size) }}</NativeSelectOption>
                <NativeSelectOption value="all">{{ i18n.t('practiceDrawAll', { n: set.questionCount }) }}</NativeSelectOption>
              </NativeSelect>
            </div>
          </fieldset>
          <p v-if="set.requiresAiGrading" class="text-sm text-muted-foreground">{{ i18n.t('practiceRequiresAiGrading') }}</p>
          <WorkspaceNotice v-if="start.message.value" tone="error" :text="i18n.t(start.message.value)" />
          <Button type="submit" class="justify-self-start" :variant="set.running ? 'outline' : 'default'" :disabled="start.busy.value"><Spinner v-if="start.busy.value" />{{ i18n.t('savedStart') }}</Button>
        </form>
      </template>
    </template>
  </div>
</template>
