<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PaidContent } from '@testready/shared'
import { ArrowRight, ChevronRight, Pencil, Plus, Sparkles } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import TutorConversation from '@/tutor/TutorConversation.vue'
import TutorDock from '@/tutor/TutorDock.vue'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Button } from '@/ui/components/button'
import { Progress } from '@/ui/components/progress'
import { useLearningConversation } from './conversations/useLearningConversation'
import LearningCheckpointResults from './records/LearningCheckpointResults.vue'
import LectureOutlineEntry from './LectureOutlineEntry.vue'
import NewBoardDialog from './boards/NewBoardDialog.vue'
import OutlineTree from './OutlineTree.vue'
import { latestCompletedCheckpoints } from './records/checkpointResults'
import { learnerOutline, syllabusModules } from './outline'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { boardRoute, editorRoute, lectureRoute, overviewRoute } from './routes'
import { domainIcons as domain } from '@/ui/domainIcons'

/**
 * A learning's front page: where to continue, its outline, progress and boards, and the tutor for questions about the
 * whole learning, with its earlier conversations about the learning. The tutor is docked beside the page, open from the
 * start on wide screens, and opens as a sheet on smaller ones.
 */
const overview = useLearningOverview()
const learningId = overview.value.id
const { canUseBoards, canAsk } = useLearningAccess()
const { conversation, tutorOpen } = useLearningConversation({ learningId, link: id => overviewRoute(learningId, id) })
const { tutorDock: wide } = useLayoutBreakpoints()
if (wide.value && canAsk.value) tutorOpen.value = true
const hasTutor = computed(() => canAsk.value || !!conversation.openId.value)
const i18n = useI18nStore()
const namingBoard = ref(false)
const checkpoints = computed(() => latestCompletedCheckpoints(overview.value.attempts))
const outline = computed(() => learnerOutline(overview.value))
/** The paid content the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)
const completed = computed(() => overview.value.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => syllabusModules(overview.value.modules, overview.value.lectures).flatMap(module => module.lectures).find(lecture => !lecture.completed))
/** Whether the learner has begun the learning: a lecture started or finished, or a checkpoint attempted. */
const begun = computed(() => overview.value.lectures.some(lecture => lecture.started || lecture.completed) || overview.value.attempts.length > 0)
</script>

<template>
  <TutorDock v-model:open="tutorOpen">
    <div class="grid max-w-3xl gap-8">
      <header class="grid justify-items-start gap-3">
        <div class="flex w-full items-start gap-3">
          <h1 class="min-w-0 flex-1 text-3xl font-semibold tracking-tight wrap-anywhere" v-bind="i18n.content">{{ overview.title }}</h1>
          <Button v-if="overview.canEdit" as-child variant="outline" size="sm" class="mt-1 shrink-0 pointer-coarse:h-11">
            <RouterLink :to="editorRoute(learningId, !overview.owned)"><Pencil aria-hidden="true" />{{ i18n.t('learningEdit') }}</RouterLink>
          </Button>
        </div>
        <MarkdownText v-if="overview.description" :text="overview.description" class="max-w-prose" v-bind="i18n.content" />
        <div v-if="next" class="flex flex-wrap items-center gap-3">
          <Button as-child>
            <RouterLink :to="lectureRoute(overview.id, next.id)">
              {{ i18n.t(begun ? 'lectureContinue' : 'learningStart') }}
              <ArrowRight class="rtl:rotate-180" aria-hidden="true" />
            </RouterLink>
          </Button>
          <span class="text-sm text-muted-foreground wrap-anywhere" v-bind="i18n.content">{{ next.title }}</span>
        </div>
        <Button v-if="hasTutor && !(wide && tutorOpen)" variant="outline" :aria-expanded="tutorOpen" @click="tutorOpen = true">
          <Sparkles aria-hidden="true" />{{ i18n.t('learningAskTutor') }}
        </Button>
      </header>
      <section class="grid gap-4 border-t pt-5 md:hidden">
        <h2 class="text-lg font-semibold">{{ i18n.t('learningOutline') }}</h2>
        <OutlineTree :modules="outline.modules" :lectures="outline.lectures">
          <template #lecture="{ lecture }">
            <button v-if="lecture.paid && overview.paid" type="button" @click="paid = overview.paid"
              class="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <LectureOutlineEntry :title="lecture.title" :completed="false" paid />
            </button>
            <RouterLink v-else :to="lectureRoute(overview.id, lecture.id)"
              class="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <LectureOutlineEntry :title="lecture.title" :completed="lecture.completed" :checkpoint="checkpoints.get(lecture.id)" />
              <ChevronRight class="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            </RouterLink>
          </template>
        </OutlineTree>
      </section>
      <section class="grid gap-3 border-t pt-5">
        <h2 class="text-lg font-semibold">{{ i18n.t('learningProgress') }}</h2>
        <div class="grid gap-2">
          <p class="text-sm">{{ i18n.t('learningLectureCount', { done: completed }, overview.lectures.length) }}</p>
          <Progress v-if="overview.lectures.length" class="max-w-sm" :model-value="100 * completed / overview.lectures.length" :aria-label="i18n.t('learningProgress')" />
        </div>
      </section>
      <LearningCheckpointResults recent />
      <section v-if="canUseBoards" class="grid gap-3 border-t pt-5 md:hidden">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold">{{ i18n.t('learningBoards') }}</h2>
          <Button size="sm" variant="outline" class="pointer-coarse:h-11" @click="namingBoard = true"><Plus aria-hidden="true" />{{ i18n.t('boardNew') }}</Button>
        </div>
        <p v-if="!overview.boards.length" class="text-sm text-muted-foreground">{{ i18n.t('boardEmpty') }}</p>
        <ul v-else class="divide-y rounded-lg border">
          <li v-for="board in overview.boards" :key="board.id">
            <RouterLink :to="boardRoute(overview.id, board.id)"
              class="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <domain.board class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 wrap-anywhere" dir="auto">{{ board.title }}</span>
            </RouterLink>
          </li>
        </ul>
        <NewBoardDialog v-model:open="namingBoard" :learning-id="overview.id" />
      </section>
      <PaidContentDialog v-model="paid" />
    </div>
    <template v-if="hasTutor" #tutor>
      <TutorConversation :conversation="conversation" :can-ask="canAsk" prompt="learningAskQuestion" intro="learningTutorIntro"
        @close="tutorOpen = false" />
    </template>
  </TutorDock>
</template>
