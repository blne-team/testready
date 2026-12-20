<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ListOrdered, RotateCcw, Shuffle } from '@lucide/vue'
import { practiceDrawSizes, type CatalogSet, type PracticeMode } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import type { PracticeStart } from '@/app/attempts'
import PaidBadge from '@/ui/PaidBadge.vue'

/**
 * Chooses how to practise one set: the whole set in order, a random draw of a chosen size, or the questions the learner
 * last answered wrongly, which is offered only when there are some. A paid set (`CatalogSet.paid`) says so instead, with
 * its collection's note on getting access.
 */
const props = defineProps<{ set: CatalogSet; busy: boolean; canStart: boolean; retrying: (choice: PracticeStart) => boolean }>()
const emit = defineEmits<{ start: [choice: PracticeStart] }>()
const i18n = useI18nStore()
const id = useId()
const mode = ref<PracticeMode>(props.set.mistakeCount ? 'mistakes' : 'sequential')
/** The draw size as the select holds it: a size, or `all` for the whole set. */
const draw = ref(String(practiceDrawSizes.find(size => size < props.set.questionCount) ?? 'all'))
const sizes = computed(() => practiceDrawSizes.filter(size => size < props.set.questionCount))

const modes = computed(() => [
  { value: 'sequential', icon: ListOrdered, label: 'practiceModeSequential', detail: i18n.t('practiceModeSequentialDetail', props.set.questionCount) },
  { value: 'random', icon: Shuffle, label: 'practiceModeRandom', detail: i18n.t('practiceModeRandomDetail') },
  {
    value: 'mistakes', icon: RotateCcw, label: 'practiceModeMistakes', disabled: !props.set.mistakeCount,
    detail: props.set.mistakeCount ? i18n.t('practiceModeMistakesDetail', { n: props.set.mistakeCount }) : i18n.t('practiceModeMistakesNone'),
  },
] satisfies { value: PracticeMode; icon: unknown; label: TextKey; detail: string; disabled?: boolean }[])

const choice = computed(() => {
  const count = mode.value === 'random' && draw.value !== 'all' ? Number(draw.value) : undefined
  return { slug: props.set.slug, version: props.set.version, mode: mode.value, count }
})
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-lg" v-bind="i18n.content">{{ set.title }}</CardTitle>
      <CardDescription>
        <span v-if="set.collectionTitle !== set.title" v-bind="i18n.content">{{ set.collectionTitle }} · </span>{{ i18n.t('catalogQuestionCount', set.questionCount) }}
      </CardDescription>
      <CardDescription v-if="set.requiresAiGrading">{{ i18n.t('practiceRequiresAiGrading') }}</CardDescription>
    </CardHeader>
    <CardContent v-if="set.paid" class="grid justify-items-start gap-2 text-sm">
      <PaidBadge />
      <p>{{ i18n.t('paidContentBody') }}</p>
      <p v-if="set.paid.note" class="whitespace-pre-line wrap-anywhere" v-bind="i18n.content">{{ set.paid.note }}</p>
    </CardContent>
    <CardContent v-else>
      <fieldset class="grid gap-2" :disabled="busy || !canStart">
        <legend class="mb-2 text-sm font-medium">{{ i18n.t('practiceModeLegend') }}</legend>
        <RadioGroup v-model="mode" class="gap-2">
          <label v-for="option in modes" :key="option.value"
            class="flex items-start gap-3 rounded-lg border p-3 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5"
            :class="option.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'">
            <RadioGroupItem class="mt-0.5" :value="option.value" :disabled="option.disabled" />
            <component :is="option.icon" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="grid min-w-0 gap-1">
              <span class="font-medium">{{ i18n.t(option.label) }}</span>
              <span class="text-muted-foreground">{{ option.detail }}</span>
            </span>
          </label>
        </RadioGroup>
        <div v-if="mode === 'random'" class="flex flex-wrap items-center gap-2 ps-1 pt-1 text-sm">
          <label :for="id + '-draw'">{{ i18n.t('practiceDrawLabel') }}</label>
          <NativeSelect :id="id + '-draw'" v-model="draw" class="w-auto">
            <NativeSelectOption v-for="size in sizes" :key="size" :value="String(size)">{{ i18n.t('catalogQuestionCount', size) }}</NativeSelectOption>
            <NativeSelectOption value="all">{{ i18n.t('practiceDrawAll', { n: set.questionCount }) }}</NativeSelectOption>
          </NativeSelect>
        </div>
      </fieldset>
    </CardContent>
    <CardFooter v-if="canStart && !set.paid">
      <Button :disabled="busy" @click="emit('start', choice)">
        <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(retrying(choice) ? 'commonRetry' : 'savedStart') }}
      </Button>
    </CardFooter>
  </Card>
</template>
