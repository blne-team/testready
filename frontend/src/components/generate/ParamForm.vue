<script setup lang="ts">
import { useExamStore } from '@/stores/exam'
import { useI18nStore } from '@/stores/i18n'
import { generationLocaleCode } from '@/i18n/locales'
import { QuestionType } from '@exameow/shared'
import BaseSwitch from '@/components/common/BaseSwitch.vue'
import GenerationQuestionTypes from './GenerationQuestionTypes.vue'
import GenerationSelectors from './GenerationSelectors.vue'

const store = useExamStore()
const i18n = useI18nStore()

function toggleType(type: QuestionType) {
  const idx = store.questionTypes.indexOf(type)
  if (idx >= 0) { store.questionTypes.splice(idx, 1); store.typeCounts[type] = 0 }
  else { store.questionTypes.push(type); store.typeCounts[type] = 5 }
}
</script>

<template>
  <div class="card-filled p-5 sm:p-6 shadow-sm border border-[rgb(var(--md-outline-variant)/0.3)]">
    <GenerationQuestionTypes :selected="store.questionTypes" :counts="store.typeCounts" :max="999" @toggle="toggleType"
      @count="(type, value) => store.typeCounts[type] = Math.max(0, value || 0)" />

    <div class="divider my-5" />

    <!-- Options -->
    <GenerationSelectors v-model:difficulty="store.difficulty" v-model:language="store.language"
      :languages="i18n.supportedLocales.map(locale => ({ value: generationLocaleCode(locale.code), label: locale.nativeName }))" />
    <div class="mt-4 grid grid-cols-2 gap-4">
      <div class="col-span-2">
        <label class="text-label-md font-semibold tracking-wide block mb-2" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genSubject') }}</label>
        <input
          v-model="store.subject"
          :placeholder="i18n.t('genSubjectPlaceholder')"
          class="input-outlined text-sm !py-3 !rounded-xl"
        />
      </div>

      <div class="col-span-2">
        <label class="text-label-md font-semibold tracking-wide block mb-2" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genTopic') }}</label>
        <input
          v-model="store.topicFilter"
          :placeholder="i18n.t('genTopicPlaceholder')"
          class="input-outlined text-sm !py-3 !rounded-xl"
        />
      </div>

      <div class="col-span-2">
        <label class="text-label-md font-semibold tracking-wide block mb-2" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genExtraPrompt') }}</label>
        <textarea
          v-model="store.extraPrompt"
          :placeholder="i18n.t('genExtraPromptPlaceholder')"
          rows="3"
          class="input-outlined text-sm !py-3 !rounded-xl w-full resize-y"
        ></textarea>
      </div>
    </div>
    <div class="flex items-start justify-between gap-4 mt-5">
      <div
        class="select-none"
        :class="store.generating ? 'opacity-40 pointer-events-none' : 'cursor-pointer'"
        @click="store.autoChapter = !store.autoChapter"
      >
        <span class="text-label-md font-semibold block">{{ i18n.t('genAutoChapter') }}</span>
        <span class="block text-body-sm mt-1" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('genAutoChapterHint') }}</span>
      </div>
      <BaseSwitch v-model="store.autoChapter" :disabled="store.generating" :aria-label="i18n.t('genAutoChapter')" />
    </div>
  </div>
</template>
