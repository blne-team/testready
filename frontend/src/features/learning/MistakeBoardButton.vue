<script setup lang="ts">
import { useRouter } from 'vue-router'
import { learningLimits, newId, type LectureAttempt } from '@testready/shared'
import { learning } from './api'
import { useLearningStore } from './store'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { boardRoute } from './routes'
import { domainIcons as domain } from '@/ui/domainIcons'

/**
 * Opens the Mistake board of a completed checkpoint attempt, making it first if the learner has none: an attempt has at
 * most one, and the Worker answers with that board if it already exists.
 */
const props = defineProps<{ learningId: string; attempt: Pick<LectureAttempt, 'id' | 'mistakeBoardId' | 'updatedAt'>; lectureTitle: string }>()
const store = useLearningStore()
const router = useRouter()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()

function makeBoard() {
  return run(async signal => {
    const date = i18n.formatDate(props.attempt.updatedAt)
    const title = i18n.t('learningMistakeBoardTitle', { title: props.lectureTitle, date }).slice(0, learningLimits.title)
    const { board } = await learning.mistakeBoard(props.learningId, newId(), props.attempt.id, title, signal)
    if (signal.aborted) return
    store.saveMistakeBoard(props.learningId, props.attempt.id, board)
    await router.push(boardRoute(props.learningId, board.id))
  }, 'boardCreateError')
}
</script>

<template>
  <Button v-if="attempt.mistakeBoardId" size="sm" variant="outline" class="pointer-coarse:h-11" as-child>
    <RouterLink :to="boardRoute(learningId, attempt.mistakeBoardId)"><domain.mistakeBoard aria-hidden="true" />{{ i18n.t('learningOpenMistakeBoard') }}</RouterLink>
  </Button>
  <Button v-else size="sm" class="pointer-coarse:h-11" :disabled="busy" @click="makeBoard">
    <Spinner v-if="busy" /><domain.mistakeBoard v-else aria-hidden="true" />{{ i18n.t('learningMakeMistakeBoard') }}
  </Button>
  <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
</template>
