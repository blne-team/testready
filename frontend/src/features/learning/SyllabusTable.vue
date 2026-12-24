<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { learningLimits, type LearningOverview, type PaidContent } from '@testready/shared'
import { Check, ChevronLeft, ChevronRight, MoreHorizontal } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationNext, PaginationPrevious,
} from '@/ui/components/pagination'
import { Badge } from '@/ui/components/badge'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import PaidBadge from '@/ui/PaidBadge.vue'
import LectureOutlineEntry from './LectureOutlineEntry.vue'
import { learnerOutline, syllabusModules } from './outline'
import { latestCompletedCheckpoints } from './checkpointResults'
import ContentName from '@/ui/ContentName.vue'

/**
 * A learning's syllabus as a table a page at a time (`learningLimits.syllabusPage` lectures): every lecture numbered in
 * syllabus order under its module, with where the learner is in it. An open lecture's row starts it; a paid one shows the
 * paid notice (`paid`); one coming soon is listed only. Why a lecture does not open shows in its status, beside its title on
 * phones. It opens on the page of the next lecture to study.
 */
const props = defineProps<{ overview: LearningOverview }>()
const emit = defineEmits<{ paid: [content: PaidContent] }>()
const i18n = useI18nStore()
const size = learningLimits.syllabusPage
const checkpoints = computed(() => latestCompletedCheckpoints(props.overview.attempts))
/** Every lecture in syllabus order, numbered from 1, with its module's title. */
const rows = computed(() => {
  const { modules, lectures } = learnerOutline(props.overview)
  return syllabusModules(modules, lectures)
    .flatMap(module => module.lectures.map(lecture => ({ ...lecture, module: module.title })))
    .map((lecture, index) => ({ ...lecture, number: index + 1 }))
})
/** The page holding the first open lecture not yet completed, or the first page. */
const startPage = () => Math.floor(Math.max(0, rows.value.findIndex(row => row.access === 'open' && !row.completed)) / size) + 1
const page = ref(startPage())
watch(() => props.overview.id, () => { page.value = startPage() })
/** The page's lectures, each saying whether it starts a module on the page, where its module's title shows. */
const shown = computed(() => rows.value.slice((page.value - 1) * size, page.value * size)
  .map((row, index, list) => ({ ...row, heading: index === 0 || list[index - 1]!.moduleId !== row.moduleId })))
const stretched = 'min-h-6 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring'
</script>

<template>
  <p v-if="!rows.length" class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
  <div v-else class="grid gap-3">
    <div class="rounded-lg border">
      <Table>
        <TableCaption class="sr-only">{{ i18n.t('learningOutline') }}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead class="w-12 text-end">{{ i18n.t('learningLectureNumber') }}</TableHead>
            <TableHead>{{ i18n.t('learningLectureColumn') }}</TableHead>
            <TableHead class="w-32 max-sm:sr-only">{{ i18n.t('learningStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <template v-for="row in shown" :key="row.id">
            <TableRow v-if="row.heading" class="bg-muted/50 hover:bg-muted/50">
              <TableHead colspan="3" scope="colgroup" class="h-auto py-2 whitespace-normal wrap-anywhere"><ContentName>{{ row.module }}</ContentName></TableHead>
            </TableRow>
            <TableRow class="relative" :class="{ 'hover:bg-transparent': row.access === 'upcoming' }">
              <TableCell class="text-end align-top tabular-nums text-muted-foreground">{{ i18n.n(row.number) }}</TableCell>
              <TableCell class="whitespace-normal">
                <RouterLink v-if="row.access === 'open'" :to="{ name: 'lecture', params: { lectureId: row.id } }" class="flex items-start gap-3" :class="stretched">
                  <LectureOutlineEntry :title="row.title" :completed="row.completed" :checkpoint="checkpoints.get(row.id)" />
                </RouterLink>
                <button v-else-if="row.access === 'paid' && overview.paid" type="button" class="flex w-full items-start gap-3 text-start"
                  :class="stretched" @click="emit('paid', overview.paid)">
                  <LectureOutlineEntry :title="row.title" :completed="false" access="paid" />
                  <PaidBadge class="sm:hidden" />
                </button>
                <span v-else class="flex items-start gap-3">
                  <LectureOutlineEntry :title="row.title" :completed="false" access="upcoming" />
                  <Badge variant="outline" class="sm:hidden">{{ i18n.t('lectureComingSoon') }}</Badge>
                </span>
              </TableCell>
              <TableCell class="align-top max-sm:hidden">
                <PaidBadge v-if="row.access === 'paid'" />
                <Badge v-else-if="row.access === 'upcoming'" variant="outline">{{ i18n.t('lectureComingSoon') }}</Badge>
                <span v-else-if="row.completed" class="inline-flex items-center gap-1 text-sm text-primary">
                  <Check class="size-4" aria-hidden="true" />{{ i18n.t('lectureCompleted') }}
                </span>
                <span v-else class="text-sm text-muted-foreground">{{ i18n.t(row.started ? 'lectureInProgress' : 'lectureNotStarted') }}</span>
              </TableCell>
            </TableRow>
          </template>
        </TableBody>
      </Table>
    </div>
    <Pagination v-if="rows.length > size" v-slot="{ page: current }" v-model:page="page" :items-per-page="size" :total="rows.length"
      :sibling-count="1" show-edges>
      <PaginationContent v-slot="{ items }">
        <PaginationPrevious class="pointer-coarse:size-11"><ChevronLeft class="rtl:rotate-180" aria-hidden="true" /></PaginationPrevious>
        <template v-for="(item, index) in items" :key="index">
          <PaginationItem v-if="item.type === 'page'" :value="item.value" :is-active="item.value === current" class="pointer-coarse:size-11">
            {{ i18n.n(item.value) }}
          </PaginationItem>
          <PaginationEllipsis v-else :index="index"><MoreHorizontal class="size-4" aria-hidden="true" /></PaginationEllipsis>
        </template>
        <PaginationNext class="pointer-coarse:size-11"><ChevronRight class="rtl:rotate-180" aria-hidden="true" /></PaginationNext>
      </PaginationContent>
    </Pagination>
  </div>
</template>
