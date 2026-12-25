<script setup lang="ts">
import { computed, reactive, useTemplateRef } from 'vue'
import equal from 'fast-deep-equal'
import { Play, Sparkles } from '@lucide/vue'
import { stepWords, storyboard, type LessonDocument, type LessonPage, type LessonProblem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { reducedMotion } from '@/lesson/motion'
import { textLanguage } from '@/lesson/objects/language'
import { objectLabel } from '@/lesson/objects/objectLabel'
import LessonProblems from './LessonProblems.vue'
import StoryboardPicture from './StoryboardPicture.vue'

/**
 * A lesson seen at once: a picture of every step as it ends, and halfway through one that moves something, page by page,
 * each with its narration and what the checks find in it. A step opens in the preview, and a page can be asked about.
 */
const props = defineProps<{ lesson: LessonDocument; problems: readonly LessonProblem[]; mediaUrl: (media: string) => string; askable: boolean }>()
/** `open` with a step, counted over the whole lesson from 1; `ask` with the words that say which page is meant. */
const emit = defineEmits<{ open: [step: number]; ask: [page: string] }>()
const i18n = useI18nStore()
const cut = reactive(new Set<string>())

/** How often each page changed while the lesson is shown: only what changed is drawn again, and marked. */
const drawn = new Map<string, { page: LessonPage; header: unknown; times: number }>()
function timesChanged(page: LessonPage) {
  const { pages: _pages, ...header } = props.lesson
  const before = drawn.get(page.id)
  const same = !!before && equal(before.page, page) && equal(before.header, header)
  const times = same ? before.times : before ? before.times + 1 : 0
  if (!same) drawn.set(page.id, { page, header, times })
  return times
}

const pages = computed(() => {
  let before = 0
  return props.lesson.pages.map((page, index) => {
    const lesson = { ...props.lesson, pages: [page] }
    const problems = props.problems.filter(problem => problem.page === page.id)
    const [start, times] = [before, timesChanged(page)]
    before += page.steps.length
    const heading = page.objects.find(({ kind }) => kind === 'heading')
    const title = heading && objectLabel(heading)
    const n = i18n.n(index + 1)
    return {
      page, lesson, title, times, key: `${page.id} ${times}`, about: title ? i18n.t('storyboardAbout', { n, title }) : i18n.t('materialPage', { n }), problems: problems.filter(problem => !problem.step),
      frames: storyboard(lesson).map(frame => ({
        frame, key: `${page.id} ${times} ${frame.step} ${frame.moment}`, words: stepWords(page.steps[frame.applied - 1]!), step: start + frame.applied,
        problems: frame.moment === 'end' ? problems.filter(problem => problem.step === frame.step) : [],
      })),
    }
  })
})

const root = useTemplateRef<HTMLElement>('root')
/** Goes to the page called `id`. */
function show(id: string) {
  const page = root.value?.querySelector<HTMLElement>(`[data-page="${CSS.escape(id)}"]`)
  page?.scrollIntoView({ behavior: reducedMotion.value ? 'auto' : 'smooth' })
  page?.focus({ preventScroll: true })
}
defineExpose({ show })
</script>

<template>
  <div ref="root" class="grid min-w-0 content-start gap-10">
    <section v-for="({ page, lesson: shown, title, times, key: pageKey, about, problems: onPage, frames }, index) in pages" :key="pageKey" :data-page="page.id" tabindex="-1" :aria-label="about"
      class="grid min-w-0 scroll-mt-4 gap-3 rounded-xl outline-none" :class="{ 'animate-mark': times }">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 class="grid min-w-0 flex-1 basis-48">
          <span class="text-sm text-muted-foreground">{{ i18n.t('lessonPage', { n: i18n.n(index + 1), total: i18n.n(pages.length) }) }}</span>
          <span v-if="title" class="font-semibold wrap-anywhere" v-bind="textLanguage(shown.lang)">{{ title }}</span>
        </h2>
        <Button v-if="askable" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :aria-label="`${i18n.t('assistantAskThis')} · ${about}`" @click="emit('ask', about)"><Sparkles aria-hidden="true" />{{ i18n.t('assistantAskThis') }}</Button>
      </div>
      <LessonProblems :problems="onPage" />
      <ol class="grid gap-4 @xl:grid-cols-2 @6xl:grid-cols-3">
        <li v-for="{ frame, key, words, step, problems: inStep } in frames" :key="key" class="grid min-w-0 content-start gap-2 rounded-xl border bg-background p-3">
          <StoryboardPicture :lesson="shown" :frame="frame" :media-url="mediaUrl" @drawn="isCut => { if (isCut) cut.add(key) }" />
          <div class="flex min-h-8 items-center gap-2">
            <h3 class="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
              {{ i18n.t('storyboardStep', { n: i18n.n(frame.applied), total: i18n.n(page.steps.length) }) }}
              <template v-if="frame.moment === 'middle'"> · {{ i18n.t('storyboardHalfway') }}</template>
            </h3>
            <Button v-if="frame.moment === 'end'" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="emit('open', step)"><Play aria-hidden="true" />{{ i18n.t('storyboardOpen') }}</Button>
          </div>
          <p v-if="words && frame.moment === 'end'" class="text-sm wrap-anywhere" v-bind="textLanguage(shown.lang)">{{ words }}</p>
          <p v-if="cut.has(key)" class="text-sm text-destructive">{{ i18n.t('storyboardWordsCut') }}</p>
          <LessonProblems :problems="inStep" />
        </li>
      </ol>
    </section>
  </div>
</template>
