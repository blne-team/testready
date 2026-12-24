<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch, type ComponentPublicInstance } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter, type LocationQueryValue } from 'vue-router'
import { Search } from '@lucide/vue'
import { refDebounced } from '@vueuse/core'
import { courseLimits, noSubject, type CourseFilter, type SubjectCourses } from '@testready/shared'
import { listKinds, readList, type ListKind } from '@/app/courses'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import PageFrame from '@/ui/PageFrame.vue'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/ui/components/input-group'
import { Toggle } from '@/ui/components/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { provideLecturePictures } from '../lecturePictures'
import ExploreList from './ExploreList.vue'

/**
 * Every course the person can reach or may know of, and what is in them, found by subject and by words in the titles.
 * What they look for is in the address, so that going back finds it as they left it and a link leads straight to it.
 */
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
provideLecturePictures()
const searchPauseMs = 300

const one = (value: LocationQueryValue | LocationQueryValue[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined
const kind = computed<ListKind>(() => listKinds.find(entry => entry === route.query.kind) ?? 'courses')
const filter = computed<CourseFilter>(() => ({ course: one(route.query.course), subject: one(route.query.subject), home: route.query.home ? true : undefined, q: one(route.query.q) }))
const look = (change: Record<string, string | undefined>) => router.replace({ query: { ...route.query, ...change } })

const words = ref(filter.value.q ?? '')
const asked = refDebounced(computed(() => words.value.trim()), searchPauseMs)
const searching = watch(asked, q => { if (q !== (filter.value.q ?? '')) void look({ q: q || undefined }) })
// Someone who types and goes on to a course at once is not called back by the search.
onBeforeRouteLeave(() => searching.stop())
watch(() => filter.value.q, q => { if ((q ?? '') !== asked.value) words.value = q ?? '' })

// The kinds scroll sideways where they do not fit: the chosen one is in view.
const kindRow = useTemplateRef<ComponentPublicInstance>('kindRow')
const showKind = () => (kindRow.value?.$el as HTMLElement | undefined)?.querySelector('[data-state=on]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
watch(kind, showKind, { flush: 'post' })
onMounted(showKind)

const subjects = shallowRef<SubjectCourses[]>([])
const { run } = useRequestTask()
// Every first page of courses names the subjects; a visit that begins with another kind asks for them alone.
onMounted(() => { if (kind.value !== 'courses') void run(async signal => { subjects.value = (await readList('courses')(null, signal)).subjects ?? [] }) })

const kinds = { courses: 'exploreCourses', lectures: 'exploreLectures', paths: 'learningPlural', sets: 'savedPracticeTitle', exams: 'navExams', materials: 'materialLibrary' } as const satisfies Record<ListKind, TextKey>
</script>

<template>
  <PageFrame :title="i18n.t('navExplore')" :description="i18n.t('exploreIntro')">
    <div class="grid gap-4">
      <InputGroup class="h-12">
        <InputGroupInput v-model="words" type="search" class="text-base" :maxlength="courseLimits.queryChars" :placeholder="i18n.t('exploreSearch')" :aria-label="i18n.t('exploreSearch')" />
        <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
      </InputGroup>
      <div class="flex flex-wrap gap-2">
        <ToggleGroup v-if="subjects.length > 1" type="single" variant="outline" :spacing="2" class="max-w-full flex-wrap" :aria-label="i18n.t('exploreSubject')" :model-value="filter.subject ?? 'all'"
          @update:model-value="value => value && look({ subject: value === 'all' ? undefined : String(value) })">
          <ToggleGroupItem value="all" class="px-3 pointer-coarse:h-11">{{ i18n.t('exploreEverySubject') }}</ToggleGroupItem>
          <ToggleGroupItem v-for="{ subject, courses } in subjects" :key="subject?.id ?? noSubject" :value="subject?.id ?? noSubject" class="px-3 pointer-coarse:h-11">
            <bdi>{{ subject?.name ?? i18n.t('exploreNoSubject') }}</bdi><span class="tabular-nums opacity-75">{{ i18n.n(courses) }}</span>
          </ToggleGroupItem>
        </ToggleGroup>
        <Toggle variant="outline" class="px-3 pointer-coarse:h-11" :model-value="!!filter.home" @update:model-value="on => look({ home: on ? '1' : undefined })">{{ i18n.t('courseOnHome') }}</Toggle>
      </div>
      <ToggleGroup ref="kindRow" type="single" class="max-w-full overflow-x-auto" :aria-label="i18n.t('exploreKind')" :model-value="kind" @update:model-value="value => value && look({ kind: value === 'courses' ? undefined : String(value) })">
        <ToggleGroupItem v-for="(label, entry) in kinds" :key="entry" :value="entry" class="px-3 pointer-coarse:h-11">{{ i18n.t(label) }}</ToggleGroupItem>
      </ToggleGroup>
    </div>
    <ExploreList :key="JSON.stringify([kind, filter])" :kind="kind" :filter="filter" @subjects="subjects = $event" />
  </PageFrame>
</template>
