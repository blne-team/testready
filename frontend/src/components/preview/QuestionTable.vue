<script setup lang="ts">
import { computed } from 'vue'
import type { Locale, Question } from '@exameow/shared'
import { useI18nStore } from '@/stores/i18n'
import MarkdownText from '@/components/common/MarkdownText.vue'
import { localeDirection } from '@/i18n/locales'

const i18n = useI18nStore()
const props = defineProps<{ questions: Question[]; questionLanguage?: Locale }>()
const direction = computed(() => props.questionLanguage ? localeDirection(props.questionLanguage) : undefined)

const typeLabel: Record<string, string> = {
  single_choice: 'typeSingle', multi_choice: 'typeMulti',
  true_false: 'typeTrueFalse', fill_blank: 'typeFillBlank',
  short_answer: 'typeShortAnswer',
}

const typeColor: Record<string, string> = {
  single_choice: 'rgb(var(--md-primary))',
  multi_choice: 'rgb(var(--md-tertiary))',
  true_false: '#B06A00',
  fill_blank: '#1B6D3C',
  short_answer: '#A8365A',
}

const typeBg: Record<string, string> = {
  single_choice: 'rgba(var(--md-primary) / 0.12)',
  multi_choice: 'rgba(var(--md-tertiary) / 0.12)',
  true_false: 'rgba(176,106,0 / 0.12)',
  fill_blank: 'rgba(27,109,60 / 0.12)',
  short_answer: 'rgba(168,54,90 / 0.12)',
}

const rows = computed(() =>
  props.questions.map((q, i) => ({
    id: q.id || `${i + 1}`,
    qtype: q.type,
    stem: q.stem,
    options: q.options,
    answer: q.answer,
    analysis: q.analysis,
  })),
)
</script>

<template>
  <div class="rounded-[24px] sm:rounded-[28px] overflow-hidden elevation-1"
       :style="{ backgroundColor: 'rgb(var(--md-surface-container-low))' }">
    <div class="overflow-x-auto -mx-0" style="-webkit-overflow-scrolling: touch;">
      <table class="w-full text-sm min-w-[560px] sm:min-w-0 table-fixed">
        <thead>
          <tr :style="{ borderBottom: '1px solid rgb(var(--md-outline-variant) / 0.3)' }">
            <th class="text-left px-3 sm:px-5 py-2.5 sm:py-3.5 text-label-sm w-8 sm:w-10" style="color: rgb(var(--md-on-surface-variant))">#</th>
            <th class="text-left px-1 sm:px-5 py-2.5 sm:py-3.5 text-label-sm w-28 sm:w-36" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableType') }}</th>
            <th class="text-left px-3 sm:px-5 py-2.5 sm:py-3.5 text-label-sm" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableQuestion') }}</th>
            <th class="text-left px-3 sm:px-5 py-2.5 sm:py-3.5 text-label-sm w-[45%] sm:w-auto hidden sm:table-cell" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableOptions') }}</th>
            <th class="text-left px-3 sm:px-5 py-2.5 sm:py-3.5 text-label-sm w-24 sm:w-28 whitespace-nowrap" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableAnswer') }}</th>
            <th class="text-left px-3 sm:px-5 py-2.5 sm:py-3.5 text-label-sm w-32 sm:w-44 hidden sm:table-cell" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableAnalysis') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, idx) in rows"
            :key="row.id"
            class="transition-colors duration-150 align-top"
            :style="{ borderBottom: '1px solid rgb(var(--md-outline-variant) / 0.12)' }"
            @mouseenter="(e: MouseEvent) => { (e.currentTarget as HTMLElement).style.backgroundColor = 'rgb(var(--md-surface-container-highest))' }"
            @mouseleave="(e: MouseEvent) => { (e.currentTarget as HTMLElement).style.backgroundColor = 'transparent' }"
          >
            <td class="px-3 sm:px-5 py-2 sm:py-3 text-body-sm" style="color: rgb(var(--md-on-surface-variant))">{{ idx + 1 }}</td>
            <td class="px-1 sm:px-5 py-2 sm:py-3">
              <span
                class="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold sm:px-3 sm:py-1"
                :style="{ backgroundColor: typeBg[row.qtype] || 'rgba(var(--md-on-surface-variant) / 0.12)', color: typeColor[row.qtype] || 'rgb(var(--md-on-surface-variant))' }"
              >
                {{ i18n.t((typeLabel[row.qtype] || row.qtype) as any) }}
              </span>
            </td>
            <td class="px-3 sm:px-5 py-2 sm:py-3 font-medium" style="color: rgb(var(--md-on-surface))">
              <MarkdownText :text="row.stem" :lang="questionLanguage" :dir="direction" />
            </td>
            <td class="px-3 sm:px-5 py-2 sm:py-3 text-body-sm hidden sm:table-cell" style="color: rgb(var(--md-on-surface-variant))">
              <ul v-if="row.options.length" class="space-y-1" :lang="questionLanguage" :dir="direction">
                <li v-for="(option, index) in row.options" :key="index" class="flex gap-1.5">
                  <span>{{ String.fromCharCode(65 + index) }}.</span>
                  <MarkdownText inline :text="option" class="min-w-0 break-words" />
                </li>
              </ul>
            </td>
            <td class="px-3 sm:px-5 py-2 sm:py-3 break-words font-semibold" style="color: rgb(var(--md-primary))"><MarkdownText inline :text="row.answer" /></td>
            <td class="px-3 sm:px-5 py-2 sm:py-3 text-body-sm hidden sm:table-cell" style="color: rgb(var(--md-on-surface-variant))">
              <MarkdownText v-if="row.analysis" :text="row.analysis" :lang="questionLanguage" :dir="direction" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
