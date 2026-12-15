<script setup lang="ts">
import { useRouter } from 'vue-router'
import { learningLimits, newId } from '@testready/shared'
import { learning } from '../api'
import { useLearningStore } from '../store'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { boardRoute } from '../routes'
import { domainIcons as domain } from '@/ui/domainIcons'

/**
 * Makes a Mistake board of the learner's open mistakes in the learning, as they are now, and opens it; its notes name
 * where each mistake is from as the Records list does. Each board is the learner's own from then on; mistakes they close
 * later stay on it.
 */
const props = defineProps<{ learningId: string; learningTitle: string }>()
const store = useLearningStore()
const router = useRouter()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
let pending: string | undefined

function makeBoard() {
  return run(async signal => {
    const title = i18n.t('learningMistakeBoardTitle', { title: props.learningTitle, date: i18n.d(Date.now(), 'date') }).slice(0, learningLimits.title)
    const sources = { lesson: i18n.t('learningMistakeFromLesson'), checkpoint: i18n.t('learningMistakeFromCheckpoint') }
    pending ??= newId()
    const { board } = await learning.mistakeBoard(props.learningId, pending, title, sources, signal)
    if (signal.aborted) return
    pending = undefined
    store.saveBoard(props.learningId, board)
    await router.push(boardRoute(props.learningId, board.id))
  }, 'boardCreateError')
}
</script>

<template>
  <Button size="sm" variant="outline" class="pointer-coarse:h-11" :disabled="busy" @click="makeBoard">
    <Spinner v-if="busy" /><domain.mistakeBoard v-else aria-hidden="true" />{{ i18n.t('learningMakeMistakeBoard') }}
  </Button>
  <WorkspaceNotice v-if="message" class="basis-full" :text="i18n.t(message)" tone="error" />
</template>
