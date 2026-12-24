<script setup lang="ts">
import { computed, reactive } from 'vue'
import { Play } from '@lucide/vue'
import { stepWords, storyboard, type LessonDocument, type LessonProblem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import StoryboardPicture from './StoryboardPicture.vue'
import { textLanguage } from '../objects/language'
import LessonProblems from './LessonProblems.vue'

/**
 * A lesson seen at once: a picture of every step as it ends, and halfway through one that moves something, page by page,
 * each with its narration and what the checks find in it. A step opens in the preview.
 */
const props = defineProps<{ lesson: LessonDocument; problems: readonly LessonProblem[]; mediaUrl: (media: string) => string }>()
/** Opens the lesson at step `step`, counted over the whole lesson from 1. */
const emit = defineEmits<{ open: [step: number] }>()
const i18n = useI18nStore()
const cut = reactive(new Set<string>())

const pages = computed(() => {
  let before = 0
  return props.lesson.pages.map(page => {
    const lesson = { ...props.lesson, pages: [page] }
    const problems = props.problems.filter(problem => problem.page === page.id)
    const start = before
    before += page.steps.length
    return {
      page, lesson, problems: problems.filter(problem => !problem.step),
      frames: storyboard(lesson).map(frame => ({
        frame, key: `${frame.step} ${frame.moment}`, words: stepWords(page.steps[frame.applied - 1]!), step: start + frame.applied,
        problems: frame.moment === 'end' ? problems.filter(problem => problem.step === frame.step) : [],
      })),
    }
  })
})
</script>

<template>
  <div class="grid content-start gap-8 p-4">
    <section v-for="({ page, lesson: shown, problems: onPage, frames }, index) in pages" :key="page.id" class="grid gap-3">
      <h2 class="text-sm font-semibold">{{ i18n.t('lessonPage', { n: index + 1, total: pages.length }) }}</h2>
      <LessonProblems :problems="onPage" />
      <ol class="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
        <li v-for="{ frame, key, words, step, problems: inStep } in frames" :key="key" class="grid content-start gap-2 rounded-xl border bg-background p-3">
          <StoryboardPicture :lesson="shown" :frame="frame" :media-url="mediaUrl" @drawn="isCut => { if (isCut) cut.add(key) }" />
          <div class="flex items-center gap-2">
            <h3 class="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
              {{ i18n.t('storyboardStep', { n: frame.applied, total: page.steps.length }) }}
              <template v-if="frame.moment === 'middle'"> · {{ i18n.t('storyboardHalfway') }}</template>
            </h3>
            <Button v-if="frame.moment === 'end'" variant="ghost" size="sm" @click="emit('open', step)">
              <Play aria-hidden="true" />{{ i18n.t('storyboardOpen') }}
            </Button>
          </div>
          <p v-if="words && frame.moment === 'end'" class="text-sm" v-bind="textLanguage(shown.lang)">{{ words }}</p>
          <p v-if="cut.has(key)" class="text-sm text-destructive">{{ i18n.t('storyboardWordsCut') }}</p>
          <LessonProblems :problems="inStep" />
        </li>
      </ol>
    </section>
  </div>
</template>
