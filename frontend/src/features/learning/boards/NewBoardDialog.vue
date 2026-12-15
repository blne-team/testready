<script setup lang="ts">
import { watch } from 'vue'
import { useRouter } from 'vue-router'
import { newId } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import RenameDialog from './RenameDialog.vue'
import { learning } from '../api'
import { boardRoute } from '../routes'
import { useLearningStore } from '../store'

const props = defineProps<{ learningId: string }>()
const open = defineModel<boolean>('open', { required: true })
const router = useRouter()
const store = useLearningStore()
const { busy, message, run } = useRequestTask()
let newBoardId: string | undefined
watch(open, value => { if (value) message.value = null })

function save(title: string) {
  return run(async signal => {
    const { board } = await learning.createBoard(props.learningId, newBoardId ??= newId(), { title }, signal)
    if (signal.aborted) return
    store.saveBoard(props.learningId, board)
    newBoardId = undefined
    open.value = false
    await router.push(boardRoute(props.learningId, board.id))
  }, 'boardCreateError')
}
</script>

<template>
  <RenameDialog v-model:open="open" title="boardNew" label="boardTitle" value="" :busy="busy" :error="message" @save="save" />
</template>
